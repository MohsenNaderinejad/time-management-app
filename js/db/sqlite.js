// sql.js bootstrap (WASM from base64, no fetch) and the current database connection.
// Generic query helpers live here; table-specific SQL lives only in repo.js / schema.js.
(function () {
  'use strict';
  let SQL = null;
  let db = null;

  async function init() {
    if (SQL) return SQL;
    const bin = Uint8Array.from(atob(window.SQL_WASM_B64), (c) => c.charCodeAt(0));
    SQL = await initSqlJs({ wasmBinary: bin }); // no fetch, no locateFile
    return SQL;
  }

  function pragmas(d) { d.run('PRAGMA foreign_keys = ON;'); }

  // Opens bytes (or a blank DB) without making it current. Throws on a non-SQLite file.
  function load(bytes) {
    const d = bytes ? new SQL.Database(bytes) : new SQL.Database();
    try {
      d.exec('SELECT count(*) FROM sqlite_master'); // forces the header check
      pragmas(d);
    } catch (e) {
      d.close();
      throw e;
    }
    return d;
  }

  function use(d) {
    if (db && db !== d) db.close();
    db = d;
  }

  // db.export() resets connection state, so foreign keys are switched back on every time.
  function exportBytes(d) {
    d = d || db;
    const bytes = d.export();
    pragmas(d);
    return bytes;
  }

  // Statements are always freed right away; none survive across a save.
  function all(sql, params, d) {
    const stmt = (d || db).prepare(sql);
    try {
      if (params) stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      return rows;
    } finally {
      stmt.free();
    }
  }
  function get(sql, params, d) { return all(sql, params, d)[0] || null; }
  function run(sql, params, d) {
    d = d || db;
    d.run(sql, params || []);
    return { changes: d.getRowsModified(), lastId: get('SELECT last_insert_rowid() AS id', null, d).id };
  }

  TB.sqlite = {
    init, load, use, exportBytes, all, get, run,
    get db() { return db; },
  };
})();
