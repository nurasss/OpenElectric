//! Локальные возможности Desktop: транзакции SQLite, атомарная запись файлов, системное хранилище секретов.
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{params_from_iter, types::Value as Sql, Connection};
use serde::Deserialize;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

type Res<T> = Result<T, String>;
type Files = BTreeMap<String, Vec<u8>>;
const TOP: [&str; 5] = ["project.json", "documents", "blobs", "releases", "refs"];
const MAX_FILES: usize = 5000;
const MAX_TOTAL: u64 = 400 * 1024 * 1024;

struct Db(Mutex<Connection>);

#[derive(Deserialize)]
struct Stmt {
    sql: String,
    args: Vec<Value>,
}

fn to_sql(v: &Value) -> Sql {
    match v {
        Value::Null => Sql::Null,
        Value::Bool(b) => Sql::Integer(*b as i64),
        Value::Number(n) => n
            .as_i64()
            .map(Sql::Integer)
            .unwrap_or_else(|| Sql::Real(n.as_f64().unwrap_or(0.0))),
        Value::String(s) => Sql::Text(s.clone()),
        other => Sql::Text(other.to_string()),
    }
}
fn from_sql(v: Sql) -> Value {
    match v {
        Sql::Null | Sql::Blob(_) => Value::Null,
        Sql::Integer(i) => i.into(),
        Sql::Real(f) => f.into(),
        Sql::Text(s) => s.into(),
    }
}
fn text(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn open_db(path: &Path) -> Res<Connection> {
    let c = Connection::open(path).map_err(text)?;
    // Второй экземпляр приложения не должен писать в ту же базу.
    c.execute_batch("PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; BEGIN IMMEDIATE; COMMIT;")
        .map_err(text)?;
    Ok(c)
}
fn tx(c: &mut Connection, stmts: &[Stmt]) -> Res<()> {
    let t = c.transaction().map_err(text)?;
    for s in stmts {
        t.execute(&s.sql, params_from_iter(s.args.iter().map(to_sql)))
            .map_err(text)?;
    }
    t.commit().map_err(text)
}
fn query(c: &Connection, sql: &str, args: &[Value]) -> Res<Vec<Map<String, Value>>> {
    let mut st = c.prepare(sql).map_err(text)?;
    let names: Vec<String> = st.column_names().map(|s| s.to_string()).collect();
    let mut rows = st
        .query(params_from_iter(args.iter().map(to_sql)))
        .map_err(text)?;
    let mut out = Vec::new();
    while let Some(r) = rows.next().map_err(text)? {
        let mut m = Map::new();
        for (i, n) in names.iter().enumerate() {
            m.insert(n.clone(), from_sql(r.get(i).map_err(text)?));
        }
        out.push(m);
    }
    Ok(out)
}

/// Запись во временный файл рядом, проверка, затем замена.
fn write_atomic(path: &Path, data: &[u8]) -> Res<()> {
    let name = path.file_name().ok_or("BAD_PATH")?.to_string_lossy();
    let tmp = path.with_file_name(format!(".{name}.tmp"));
    let result = (|| {
        let mut f = File::create(&tmp).map_err(text)?;
        f.write_all(data).map_err(text)?;
        f.sync_all().map_err(text)?;
        let back = fs::read(&tmp).map_err(text)?;
        if Sha256::digest(&back) != Sha256::digest(data) {
            return Err("CHECKSUM".into());
        }
        fs::rename(&tmp, path).map_err(text)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}
fn safe_rel(rel: &str) -> Res<PathBuf> {
    let p = Path::new(rel);
    let ok = p.components().all(|c| matches!(c, Component::Normal(_)))
        && !rel.contains('\\')
        && TOP.contains(&rel.split('/').next().unwrap_or(""));
    ok.then(|| p.to_path_buf()).ok_or_else(|| "PKG_PATH".into())
}
/// Рабочая папка заменяется целиком; чужие файлы в выбранной папке не трогаются.
fn write_folder(target: &Path, files: &Files) -> Res<()> {
    if target.exists() {
        for e in fs::read_dir(target).map_err(text)? {
            let n = e.map_err(text)?.file_name();
            if !TOP.contains(&n.to_string_lossy().as_ref()) {
                return Err("FOLDER_NOT_EMPTY".into());
            }
        }
    }
    let name = target.file_name().ok_or("BAD_PATH")?.to_string_lossy();
    let tmp = target.with_file_name(format!(".{name}.new"));
    let old = target.with_file_name(format!(".{name}.old"));
    if tmp.exists() {
        fs::remove_dir_all(&tmp).map_err(text)?;
    }
    let written = (|| {
        for (rel, data) in files {
            let p = tmp.join(safe_rel(rel)?);
            fs::create_dir_all(p.parent().ok_or("BAD_PATH")?).map_err(text)?;
            write_atomic(&p, data)?;
        }
        Ok(())
    })();
    if let Err(e) = written {
        let _ = fs::remove_dir_all(&tmp);
        return Err(e);
    }
    if target.exists() {
        if old.exists() {
            fs::remove_dir_all(&old).map_err(text)?;
        }
        fs::rename(target, &old).map_err(text)?;
    }
    if let Err(e) = fs::rename(&tmp, target) {
        let _ = fs::rename(&old, target);
        return Err(text(e));
    }
    let _ = fs::remove_dir_all(&old);
    Ok(())
}
fn read_folder(root: &Path) -> Res<Files> {
    let mut out = Files::new();
    let mut total = 0u64;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for e in fs::read_dir(&dir).map_err(text)? {
            let e = e.map_err(text)?;
            let kind = e.file_type().map_err(text)?;
            let path = e.path();
            let rel = path.strip_prefix(root).map_err(text)?;
            let rel = rel.to_string_lossy().replace('\\', "/");
            // Индексы, кэши и прочие файлы папки в проект не входят; ссылки не раскрываются.
            if safe_rel(&rel).is_err() || kind.is_symlink() {
                continue;
            }
            if kind.is_dir() {
                stack.push(path);
                continue;
            }
            total += e.metadata().map_err(text)?.len();
            if total > MAX_TOTAL || out.len() >= MAX_FILES {
                return Err("LIMIT".into());
            }
            out.insert(rel, fs::read(&path).map_err(text)?);
        }
    }
    Ok(out)
}

#[tauri::command]
fn db_tx(db: State<Db>, stmts: Vec<Stmt>) -> Res<()> {
    tx(&mut *db.0.lock().map_err(text)?, &stmts)
}
#[tauri::command]
fn db_query(db: State<Db>, sql: String, args: Vec<Value>) -> Res<Vec<Map<String, Value>>> {
    query(&*db.0.lock().map_err(text)?, &sql, &args)
}
#[tauri::command(async)]
fn save_file(app: AppHandle, name: String, data: Vec<u8>) -> Res<bool> {
    let clean = name.replace(['/', '\\', ':'], "_");
    let Some(path) = app
        .dialog()
        .file()
        .set_file_name(clean)
        .blocking_save_file()
    else {
        return Ok(false);
    };
    write_atomic(&path.into_path().map_err(text)?, &data)?;
    Ok(true)
}
#[tauri::command(async)]
fn save_folder(app: AppHandle, files: Files) -> Res<bool> {
    let Some(path) = app.dialog().file().blocking_pick_folder() else {
        return Ok(false);
    };
    write_folder(&path.into_path().map_err(text)?, &files)?;
    Ok(true)
}
#[tauri::command(async)]
fn open_folder(app: AppHandle) -> Res<Option<Files>> {
    let Some(path) = app.dialog().file().blocking_pick_folder() else {
        return Ok(None);
    };
    read_folder(&path.into_path().map_err(text)?).map(Some)
}
fn entry() -> Res<keyring::Entry> {
    keyring::Entry::new("kz.nuraslabs.openelectric", "session").map_err(text)
}
#[tauri::command(async)]
fn secret_get() -> Res<Option<String>> {
    match entry()?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(text(e)),
    }
}
#[tauri::command(async)]
fn secret_set(value: Option<String>) -> Res<()> {
    let e = entry()?;
    match value {
        Some(v) => e.set_password(&v).map_err(text),
        None => match e.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(text(e)),
        },
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            fs::create_dir_all(&dir)?;
            match open_db(&dir.join("openelectric.db")) {
                Ok(c) => app.manage(Db(Mutex::new(c))),
                Err(e) => {
                    app.dialog()
                        .message(format!("OpenElectric: {e}"))
                        .blocking_show();
                    std::process::exit(1);
                }
            };
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db_tx,
            db_query,
            save_file,
            save_folder,
            open_folder,
            secret_get,
            secret_set
        ])
        .run(tauri::generate_context!())
        .expect("не удалось запустить OpenElectric");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn files(name: &str) -> Files {
        BTreeMap::from([
            ("project.json".to_string(), name.as_bytes().to_vec()),
            ("documents/a.json".to_string(), b"{}".to_vec()),
        ])
    }
    #[test]
    fn transaction_is_atomic_and_database_is_exclusive() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("x.db");
        let mut c = open_db(&p).unwrap();
        let s = |sql: &str, args: Vec<Value>| Stmt {
            sql: sql.into(),
            args,
        };
        tx(&mut c, &[s("CREATE TABLE t(a TEXT, b INTEGER)", vec![])]).unwrap();
        let bad = [
            s("INSERT INTO t VALUES(?,?)", vec!["Қ".into(), 1.into()]),
            s("INSERT INTO нет VALUES(1)", vec![]),
        ];
        assert!(tx(&mut c, &bad).is_err());
        assert!(query(&c, "SELECT * FROM t", &[]).unwrap().is_empty());
        tx(&mut c, &bad[..1]).unwrap();
        assert_eq!(
            query(&c, "SELECT * FROM t WHERE b=?", &[1.into()]).unwrap()[0]["a"],
            "Қ"
        );
        assert!(open_db(&p).unwrap_err().contains("locked"));
    }
    #[test]
    fn folder_is_replaced_whole_and_foreign_files_are_kept() {
        let d = tempfile::tempdir().unwrap();
        let t = d.path().join("проект");
        write_folder(&t, &files("1")).unwrap();
        write_folder(&t, &files("2")).unwrap();
        assert_eq!(read_folder(&t).unwrap(), files("2"));
        let mut evil = files("3");
        evil.insert("../evil".into(), vec![]);
        assert_eq!(write_folder(&t, &evil).unwrap_err(), "PKG_PATH");
        assert_eq!(read_folder(&t).unwrap(), files("2"));
        fs::write(t.join("фото.jpg"), b"x").unwrap();
        assert_eq!(
            write_folder(&t, &files("4")).unwrap_err(),
            "FOLDER_NOT_EMPTY"
        );
        assert_eq!(read_folder(&t).unwrap(), files("2"));
        assert_eq!(fs::read_dir(d.path()).unwrap().count(), 1);
    }
}
