/**
 * CS2 LAN Match System - Datenbank-Modul
 * 
 * Verwendet sql.js (SQLite kompiliert zu WebAssembly) für Portabilität.
 * Keine native Kompilierung erforderlich.
 */

const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

// Datenbank-Dateipfad
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'cspanel.db');

// Globale Datenbank-Instanz
let db = null;
let dbReady = null;

/**
 * Initialisiert die Datenbank
 * @returns {Promise} Promise das resolved wenn DB bereit ist
 */
async function initDatabase() {
    if (db) return db;
    
    const SQL = await initSqlJs();
    
    // Bestehende DB laden oder neue erstellen
    if (fs.existsSync(DB_PATH)) {
        const buffer = fs.readFileSync(DB_PATH);
        db = new SQL.Database(buffer);
        console.log(`Datenbank geladen: ${DB_PATH}`);
    } else {
        db = new SQL.Database();
        console.log(`Neue Datenbank erstellt: ${DB_PATH}`);
    }
    
    // Schema erstellen
    createSchema();
    
    // Default-Daten einfügen
    insertDefaults();
    
    // Datenbank speichern
    saveDatabase();
    
    return db;
}

/**
 * Speichert die Datenbank auf Disk
 */
function saveDatabase() {
    if (!db) return;
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_PATH, buffer);
}

/**
 * Erstellt das Datenbank-Schema
 */
function createSchema() {
    // SERVERS TABELLE (erweitert für RCON)
    db.run(`
        CREATE TABLE IF NOT EXISTS servers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            host TEXT NOT NULL,
            port INTEGER NOT NULL DEFAULT 27015,
            rcon_password TEXT NOT NULL,
            gotv_port INTEGER DEFAULT 27020,
            enabled INTEGER DEFAULT 1,
            status TEXT DEFAULT 'offline',
            current_map TEXT,
            player_count INTEGER DEFAULT 0,
            last_seen DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    
    db.run(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            password TEXT NOT NULL,
            is_admin INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    
    // NEUE TABELLEN
    db.run(`
        CREATE TABLE IF NOT EXISTS players (
            steam_id TEXT PRIMARY KEY,
            nickname TEXT NOT NULL,
            elo INTEGER DEFAULT 1000,
            status TEXT DEFAULT 'offline',
            current_match_id INTEGER,
            last_seen DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    
    db.run(`
        CREATE TABLE IF NOT EXISTS matches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            server_id INTEGER,
            status TEXT DEFAULT 'picking_teams',
            map TEXT,
            team1_captain_steam_id TEXT,
            team2_captain_steam_id TEXT,
            team1_name TEXT DEFAULT 'Team 1',
            team2_name TEXT DEFAULT 'Team 2',
            team1_score INTEGER DEFAULT 0,
            team2_score INTEGER DEFAULT 0,
            team1_start_side TEXT,
            veto_coin_winner INTEGER,
            current_pick_team INTEGER,
            current_pick_number INTEGER DEFAULT 0,
            disconnect_steam_id TEXT,
            disconnect_deadline DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            started_at DATETIME,
            finished_at DATETIME
        )
    `);
    
    db.run(`
        CREATE TABLE IF NOT EXISTS match_players (
            match_id INTEGER NOT NULL,
            steam_id TEXT NOT NULL,
            team INTEGER,
            pick_order INTEGER,
            kills INTEGER DEFAULT 0,
            deaths INTEGER DEFAULT 0,
            assists INTEGER DEFAULT 0,
            mvps INTEGER DEFAULT 0,
            score INTEGER DEFAULT 0,
            PRIMARY KEY (match_id, steam_id)
        )
    `);
    
    db.run(`
        CREATE TABLE IF NOT EXISTS map_pool (
            map_name TEXT PRIMARY KEY,
            display_name TEXT NOT NULL,
            image_url TEXT,
            enabled INTEGER DEFAULT 1,
            sort_order INTEGER DEFAULT 0
        )
    `);
    
    db.run(`
        CREATE TABLE IF NOT EXISTS match_vetos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            match_id INTEGER NOT NULL,
            team INTEGER NOT NULL,
            map_name TEXT NOT NULL,
            action TEXT NOT NULL,
            veto_order INTEGER NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    
    db.run(`
        CREATE TABLE IF NOT EXISTS chat_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            steam_id TEXT,
            nickname TEXT NOT NULL,
            message TEXT NOT NULL,
            message_type TEXT DEFAULT 'chat',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    
    db.run(`
        CREATE TABLE IF NOT EXISTS config (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            description TEXT,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    
    db.run(`
        CREATE TABLE IF NOT EXISTS queue_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            steam_id TEXT NOT NULL,
            action TEXT NOT NULL,
            match_id INTEGER,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    
    db.run(`
        CREATE TABLE IF NOT EXISTS elo_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            steam_id TEXT NOT NULL,
            match_id INTEGER,
            elo_before INTEGER NOT NULL,
            elo_after INTEGER NOT NULL,
            elo_change INTEGER NOT NULL,
            reason TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    
    // Indizes
    db.run(`CREATE INDEX IF NOT EXISTS idx_players_status ON players(status)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_players_elo ON players(elo DESC)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(status)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_matches_server ON matches(server_id)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_match_players_match ON match_players(match_id)`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_chat_created ON chat_messages(created_at DESC)`);
}

/**
 * Fügt Default-Daten ein
 */
function insertDefaults() {
    // Default Admin-User
    const existingUser = queryOne('SELECT * FROM users WHERE username = ?', ['admin']);
    if (!existingUser) {
        const hashedPassword = bcrypt.hashSync('lanparty2024', 10);
        run('INSERT INTO users (username, password, is_admin) VALUES (?, ?, 1)', 
            ['admin', hashedPassword]);
        console.log('Default admin user created: admin / lanparty2024');
    }
    
    // Default Config
    const defaultConfig = [
        ['offline_mode', 'false', 'Steam Login deaktivieren'],
        ['elo_adjustment_enabled', 'true', 'ELO nach Matches anpassen'],
        ['auto_pick_enabled', 'true', 'Auto-Pick bei Timeout'],
        ['auto_ban_enabled', 'true', 'Auto-Ban bei Timeout'],
        ['default_elo', '1000', 'Standard-ELO für neue Spieler'],
        ['pick_timeout', '30', 'Sekunden für Pick/Ban'],
        ['disconnect_timeout', '60', 'Sekunden Reconnect-Zeit'],
        ['min_players_per_team', '5', 'Spieler pro Team'],
        ['chat_history_limit', '100', 'Chat-Nachrichten Limit']
    ];
    
    for (const [key, value, description] of defaultConfig) {
        run(`INSERT OR IGNORE INTO config (key, value, description) VALUES (?, ?, ?)`,
            [key, value, description]);
    }
    
    // Default Map Pool
    const defaultMaps = [
        ['de_mirage', 'Mirage', '/images/maps/mirage.jpg', 1, 1],
        ['de_inferno', 'Inferno', '/images/maps/inferno.jpg', 1, 2],
        ['de_dust2', 'Dust II', '/images/maps/dust2.jpg', 1, 3],
        ['de_ancient', 'Ancient', '/images/maps/ancient.jpg', 1, 4],
        ['de_anubis', 'Anubis', '/images/maps/anubis.jpg', 1, 5],
        ['de_nuke', 'Nuke', '/images/maps/nuke.jpg', 1, 6],
        ['de_vertigo', 'Vertigo', '/images/maps/vertigo.jpg', 1, 7]
    ];
    
    for (const [mapName, displayName, imageUrl, enabled, sortOrder] of defaultMaps) {
        run(`INSERT OR IGNORE INTO map_pool (map_name, display_name, image_url, enabled, sort_order) 
             VALUES (?, ?, ?, ?, ?)`, [mapName, displayName, imageUrl, enabled, sortOrder]);
    }
}

// QUERY HELPER FUNKTIONEN

function queryAll(sql, params = []) {
    if (!db) throw new Error('Database not initialized');
    const stmt = db.prepare(sql);
    stmt.bind(params);
    
    const results = [];
    while (stmt.step()) {
        results.push(stmt.getAsObject());
    }
    stmt.free();
    return results;
}

function queryOne(sql, params = []) {
    const results = queryAll(sql, params);
    return results.length > 0 ? results[0] : null;
}

function run(sql, params = []) {
    if (!db) throw new Error('Database not initialized');
    db.run(sql, params);
    saveDatabase();
    
    const lastId = queryOne('SELECT last_insert_rowid() as id');
    return {
        changes: db.getRowsModified(),
        lastInsertRowid: lastId ? lastId.id : 0
    };
}

// CONFIG HELPER FUNKTIONEN

function getConfig(key, defaultValue = null) {
    const row = queryOne('SELECT value FROM config WHERE key = ?', [key]);
    return row ? row.value : defaultValue;
}

function setConfig(key, value) {
    run(`INSERT OR REPLACE INTO config (key, value, updated_at) 
         VALUES (?, ?, datetime('now'))`, [key, value]);
}

function getConfigBool(key, defaultValue = false) {
    const value = getConfig(key);
    if (value === null) return defaultValue;
    return value === 'true' || value === '1';
}

function getConfigInt(key, defaultValue = 0) {
    const value = getConfig(key);
    if (value === null) return defaultValue;
    const parsed = parseInt(value, 10);
    return isNaN(parsed) ? defaultValue : parsed;
}

function getAllConfig() {
    const rows = queryAll('SELECT key, value, description FROM config');
    const config = {};
    for (const row of rows) {
        config[row.key] = { value: row.value, description: row.description };
    }
    return config;
}

// MAP HELPER FUNKTIONEN

function getEnabledMaps() {
    return queryAll(`
        SELECT map_name, display_name, image_url, sort_order 
        FROM map_pool WHERE enabled = 1 ORDER BY sort_order ASC
    `);
}

function getAllMaps() {
    return queryAll(`
        SELECT map_name, display_name, image_url, enabled, sort_order 
        FROM map_pool ORDER BY sort_order ASC
    `);
}

// EXPORT

module.exports = {
    initDatabase,
    saveDatabase,
    queryAll,
    queryOne,
    run,
    getDb: () => db,
    getConfig,
    setConfig,
    getConfigBool,
    getConfigInt,
    getAllConfig,
    getEnabledMaps,
    getAllMaps
};
