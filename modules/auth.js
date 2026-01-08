/**
 * CS2 LAN Match System - Authentifizierungs-Modul
 * 
 * Unterstützt:
 * - Steam OAuth (wenn Internet verfügbar)
 * - Offline-Modus (manuelle Eingabe von Nickname + SteamID)
 */

const passport = require('passport');
const SteamStrategy = require('passport-steam').Strategy;
const { queryOne, run, getConfigBool, getConfigInt } = require('../db');

// Konfiguration
let steamStrategyConfigured = false;

/**
 * Initialisiert Passport mit Steam-Strategy
 * @param {string} baseUrl - Basis-URL der App (z.B. http://localhost:3000)
 * @param {string} apiKey - Steam Web API Key
 */
function initPassport(baseUrl, apiKey) {
    // Serialisierung für Session
    passport.serializeUser((user, done) => {
        done(null, user.steam_id);
    });

    passport.deserializeUser((steamId, done) => {
        const player = queryOne('SELECT * FROM players WHERE steam_id = ?', [steamId]);
        if (player) {
            done(null, player);
        } else {
            done(null, false);
        }
    });

    // Steam Strategy nur konfigurieren wenn API Key vorhanden
    if (apiKey && apiKey.length > 0) {
        try {
            passport.use(new SteamStrategy({
                returnURL: `${baseUrl}/auth/steam/callback`,
                realm: baseUrl,
                apiKey: apiKey
            }, (identifier, profile, done) => {
                // Steam-Profil verarbeiten
                const steamId = profile.id;
                const nickname = profile.displayName || `Player_${steamId.slice(-4)}`;
                const avatarUrl = profile.photos && profile.photos[2] ? profile.photos[2].value : null;

                // Spieler in DB suchen oder anlegen
                let player = queryOne('SELECT * FROM players WHERE steam_id = ?', [steamId]);

                if (player) {
                    // Bestehenden Spieler aktualisieren
                    run(`UPDATE players SET 
                         nickname = ?, 
                         last_seen = datetime('now'),
                         status = 'idle'
                         WHERE steam_id = ?`, [nickname, steamId]);
                    player = queryOne('SELECT * FROM players WHERE steam_id = ?', [steamId]);
                } else {
                    // Neuen Spieler anlegen
                    const defaultElo = getConfigInt('default_elo', 1000);
                    run(`INSERT INTO players (steam_id, nickname, elo, status, last_seen, created_at)
                         VALUES (?, ?, ?, 'idle', datetime('now'), datetime('now'))`,
                        [steamId, nickname, defaultElo]);
                    player = queryOne('SELECT * FROM players WHERE steam_id = ?', [steamId]);
                    
                    // ELO-History für neuen Spieler
                    run(`INSERT INTO elo_history (steam_id, elo_before, elo_after, elo_change, reason)
                         VALUES (?, 0, ?, ?, 'initial_registration')`,
                        [steamId, defaultElo, defaultElo]);
                }

                // Avatar-URL speichern (optional, für UI)
                player.avatar_url = avatarUrl;

                return done(null, player);
            }));
            
            steamStrategyConfigured = true;
            console.log('Steam OAuth konfiguriert');
        } catch (err) {
            console.error('Fehler bei Steam OAuth Konfiguration:', err.message);
            steamStrategyConfigured = false;
        }
    } else {
        console.log('Kein Steam API Key - nur Offline-Modus verfügbar');
    }

    return passport;
}

/**
 * Prüft ob Steam OAuth verfügbar ist
 * @returns {boolean}
 */
function isSteamAuthAvailable() {
    return steamStrategyConfigured && !getConfigBool('offline_mode', false);
}

/**
 * Prüft ob Offline-Modus aktiv ist
 * @returns {boolean}
 */
function isOfflineMode() {
    return getConfigBool('offline_mode', false) || !steamStrategyConfigured;
}

/**
 * Validiert eine SteamID64
 * @param {string} steamId 
 * @returns {boolean}
 */
function isValidSteamId64(steamId) {
    if (!steamId || typeof steamId !== 'string') return false;
    const trimmed = steamId.trim();
    return /^7656\d{13}$/.test(trimmed);
}

/**
 * Validiert einen Nickname
 * @param {string} nickname 
 * @returns {boolean}
 */
function isValidNickname(nickname) {
    if (!nickname || typeof nickname !== 'string') return false;
    const trimmed = nickname.trim();
    // 2-32 Zeichen, alphanumerisch + einige Sonderzeichen
    return trimmed.length >= 2 && trimmed.length <= 32 && /^[a-zA-Z0-9_\-\.\s]+$/.test(trimmed);
}

/**
 * Registriert/Authentifiziert einen Spieler im Offline-Modus
 * @param {string} steamId - SteamID64
 * @param {string} nickname - Spielername
 * @returns {Object} { success, player, error }
 */
function offlineLogin(steamId, nickname) {
    // Validierung
    if (!isValidSteamId64(steamId)) {
        return { 
            success: false, 
            error: 'Ungültige SteamID64. Format: 17-stellige Zahl beginnend mit 7656' 
        };
    }

    if (!isValidNickname(nickname)) {
        return { 
            success: false, 
            error: 'Ungültiger Nickname. 2-32 Zeichen, nur Buchstaben, Zahlen, _-. erlaubt' 
        };
    }

    const cleanSteamId = steamId.trim();
    const cleanNickname = nickname.trim();

    // Spieler suchen oder anlegen
    let player = queryOne('SELECT * FROM players WHERE steam_id = ?', [cleanSteamId]);

    if (player) {
        // Bestehenden Spieler aktualisieren
        run(`UPDATE players SET 
             nickname = ?, 
             last_seen = datetime('now'),
             status = 'idle'
             WHERE steam_id = ?`, [cleanNickname, cleanSteamId]);
        player = queryOne('SELECT * FROM players WHERE steam_id = ?', [cleanSteamId]);
    } else {
        // Neuen Spieler anlegen
        const defaultElo = getConfigInt('default_elo', 1000);
        run(`INSERT INTO players (steam_id, nickname, elo, status, last_seen, created_at)
             VALUES (?, ?, ?, 'idle', datetime('now'), datetime('now'))`,
            [cleanSteamId, cleanNickname, defaultElo]);
        player = queryOne('SELECT * FROM players WHERE steam_id = ?', [cleanSteamId]);

        // ELO-History für neuen Spieler
        run(`INSERT INTO elo_history (steam_id, elo_before, elo_after, elo_change, reason)
             VALUES (?, 0, ?, ?, 'initial_registration')`,
            [cleanSteamId, defaultElo, defaultElo]);
    }

    return { success: true, player };
}

/**
 * Logout - Spieler auf offline setzen
 * @param {string} steamId 
 */
function logout(steamId) {
    if (!steamId) return;
    
    run(`UPDATE players SET status = 'offline', last_seen = datetime('now') 
         WHERE steam_id = ?`, [steamId]);
}

/**
 * Middleware: Prüft ob User eingeloggt ist
 */
function isAuthenticated(req, res, next) {
    if (req.isAuthenticated && req.isAuthenticated()) {
        return next();
    }
    
    // Session-basierte Auth für Offline-Modus
    if (req.session && req.session.player) {
        req.user = req.session.player;
        return next();
    }

    // Nicht eingeloggt
    if (req.xhr || req.headers.accept?.includes('application/json')) {
        return res.status(401).json({ success: false, error: 'Nicht eingeloggt' });
    }
    
    res.redirect('/login');
}

/**
 * Middleware: Prüft ob User Admin ist
 */
function isAdmin(req, res, next) {
    // Erst Auth prüfen
    if (!req.user && !req.session?.player) {
        if (req.xhr || req.headers.accept?.includes('application/json')) {
            return res.status(401).json({ success: false, error: 'Nicht eingeloggt' });
        }
        return res.redirect('/login');
    }

    // Admin-Check über users-Tabelle (für Web-Panel Admins)
    if (req.session?.adminUser) {
        return next();
    }

    // Kein Admin
    if (req.xhr || req.headers.accept?.includes('application/json')) {
        return res.status(403).json({ success: false, error: 'Keine Admin-Rechte' });
    }
    
    res.status(403).render('error', { 
        title: 'Zugriff verweigert',
        message: 'Diese Seite erfordert Admin-Rechte.' 
    });
}

/**
 * Aktualisiert den Status eines Spielers
 * @param {string} steamId 
 * @param {string} status - 'offline', 'idle', 'ready', 'picking', 'in_match'
 */
function updatePlayerStatus(steamId, status) {
    const validStatuses = ['offline', 'idle', 'ready', 'picking', 'in_match'];
    if (!validStatuses.includes(status)) {
        throw new Error(`Ungültiger Status: ${status}`);
    }
    
    run(`UPDATE players SET status = ?, last_seen = datetime('now') WHERE steam_id = ?`, 
        [status, steamId]);
}

/**
 * Holt den aktuellen Spieler aus Request
 * @param {Request} req 
 * @returns {Object|null}
 */
function getCurrentPlayer(req) {
    if (req.user) return req.user;
    if (req.session?.player) return req.session.player;
    return null;
}

/**
 * Holt einen Spieler per SteamID (mit aktuellem Status aus DB)
 * @param {string} steamId 
 * @returns {Object|null}
 */
function getPlayer(steamId) {
    return queryOne('SELECT * FROM players WHERE steam_id = ?', [steamId]);
}

/**
 * Holt alle Online-Spieler
 * @returns {Array}
 */
function getOnlinePlayers() {
    return require('../db').queryAll(`
        SELECT * FROM players 
        WHERE status != 'offline' 
        ORDER BY elo DESC
    `);
}

module.exports = {
    initPassport,
    passport,
    isSteamAuthAvailable,
    isOfflineMode,
    isValidSteamId64,
    isValidNickname,
    offlineLogin,
    logout,
    isAuthenticated,
    isAdmin,
    updatePlayerStatus,
    getCurrentPlayer,
    getPlayer,
    getOnlinePlayers
};
