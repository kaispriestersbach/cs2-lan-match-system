/**
 * CS2 LAN Match System - Auth Routes
 * 
 * Routen für Steam OAuth und Offline-Modus Login
 */

const express = require('express');
const router = express.Router();
const passport = require('passport');
const bcrypt = require('bcryptjs');

const { queryOne, run, getConfigBool } = require('../db');
const { 
    isSteamAuthAvailable, 
    isOfflineMode, 
    offlineLogin, 
    logout,
    isValidSteamId64,
    isValidNickname
} = require('../modules/auth');

// ============================================================================
// LOGIN PAGE
// ============================================================================

/**
 * GET /login
 * Login-Seite anzeigen
 */
router.get('/login', (req, res) => {
    // Bereits eingeloggt?
    if (req.session?.player || req.isAuthenticated?.()) {
        return res.redirect('/lobby');
    }

    res.render('login', {
        title: 'Login',
        steamAuthAvailable: isSteamAuthAvailable(),
        offlineMode: isOfflineMode(),
        error: req.query.error || null
    });
});

// ============================================================================
// STEAM OAUTH
// ============================================================================

/**
 * GET /auth/steam
 * Startet Steam OAuth Flow
 */
router.get('/auth/steam', (req, res, next) => {
    if (!isSteamAuthAvailable()) {
        return res.redirect('/login?error=Steam Login nicht verfügbar');
    }
    
    passport.authenticate('steam', { failureRedirect: '/login' })(req, res, next);
});

/**
 * GET /auth/steam/callback
 * Steam OAuth Callback
 */
router.get('/auth/steam/callback',
    passport.authenticate('steam', { failureRedirect: '/login?error=Steam Login fehlgeschlagen' }),
    (req, res) => {
        // Spieler in Session speichern
        req.session.player = req.user;
        
        // System-Nachricht im Chat
        run(`INSERT INTO chat_messages (steam_id, nickname, message, message_type)
             VALUES (?, ?, ?, 'system')`,
            [req.user.steam_id, req.user.nickname, `${req.user.nickname} ist beigetreten`]);

        res.redirect('/lobby');
    }
);

// ============================================================================
// OFFLINE LOGIN
// ============================================================================

/**
 * POST /auth/offline
 * Offline-Login mit manueller SteamID + Nickname
 */
router.post('/auth/offline', (req, res) => {
    const { steam_id, nickname } = req.body;

    // Validierung
    if (!steam_id || !nickname) {
        if (req.xhr || req.headers.accept?.includes('application/json')) {
            return res.status(400).json({ 
                success: false, 
                error: 'SteamID und Nickname sind erforderlich' 
            });
        }
        return res.redirect('/login?error=SteamID und Nickname erforderlich');
    }

    // Offline-Login durchführen
    const result = offlineLogin(steam_id, nickname);

    if (!result.success) {
        if (req.xhr || req.headers.accept?.includes('application/json')) {
            return res.status(400).json(result);
        }
        return res.redirect(`/login?error=${encodeURIComponent(result.error)}`);
    }

    // Spieler in Session speichern
    req.session.player = result.player;

    // System-Nachricht im Chat
    run(`INSERT INTO chat_messages (steam_id, nickname, message, message_type)
         VALUES (?, ?, ?, 'system')`,
        [result.player.steam_id, result.player.nickname, `${result.player.nickname} ist beigetreten`]);

    if (req.xhr || req.headers.accept?.includes('application/json')) {
        return res.json({ success: true, player: result.player });
    }
    
    res.redirect('/lobby');
});

// ============================================================================
// LOGOUT
// ============================================================================

/**
 * POST /auth/logout
 * Logout
 */
router.post('/auth/logout', (req, res) => {
    const player = req.session?.player || req.user;
    
    if (player) {
        // Status auf offline setzen
        logout(player.steam_id);

        // System-Nachricht im Chat
        run(`INSERT INTO chat_messages (steam_id, nickname, message, message_type)
             VALUES (?, ?, ?, 'system')`,
            [player.steam_id, player.nickname, `${player.nickname} hat die Lobby verlassen`]);
    }

    // Session zerstören
    req.session.destroy((err) => {
        if (err) {
            console.error('Session destroy error:', err);
        }
        
        if (req.xhr || req.headers.accept?.includes('application/json')) {
            return res.json({ success: true });
        }
        
        res.redirect('/login');
    });
});

/**
 * GET /auth/logout
 * Logout (GET für einfache Links)
 */
router.get('/auth/logout', (req, res) => {
    const player = req.session?.player || req.user;
    
    if (player) {
        logout(player.steam_id);
    }

    req.session.destroy(() => {
        res.redirect('/login');
    });
});

// ============================================================================
// ADMIN LOGIN (für Panel-Zugriff)
// ============================================================================

/**
 * GET /admin/login
 * Admin-Login Seite
 */
router.get('/admin/login', (req, res) => {
    if (req.session?.adminUser) {
        return res.redirect('/admin');
    }
    
    res.render('admin-login', {
        title: 'Admin Login',
        error: req.query.error || null
    });
});

/**
 * POST /admin/login
 * Admin-Login verarbeiten
 */
router.post('/admin/login', (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        if (req.xhr || req.headers.accept?.includes('application/json')) {
            return res.status(400).json({ success: false, error: 'Username und Passwort erforderlich' });
        }
        return res.redirect('/admin/login?error=Username und Passwort erforderlich');
    }

    // User in DB suchen
    const user = queryOne('SELECT * FROM users WHERE username = ?', [username]);

    if (!user) {
        if (req.xhr || req.headers.accept?.includes('application/json')) {
            return res.status(401).json({ success: false, error: 'Ungültige Anmeldedaten' });
        }
        return res.redirect('/admin/login?error=Ungültige Anmeldedaten');
    }

    // Passwort prüfen
    const passwordValid = bcrypt.compareSync(password, user.password);

    if (!passwordValid) {
        if (req.xhr || req.headers.accept?.includes('application/json')) {
            return res.status(401).json({ success: false, error: 'Ungültige Anmeldedaten' });
        }
        return res.redirect('/admin/login?error=Ungültige Anmeldedaten');
    }

    // Admin-Session erstellen
    req.session.adminUser = {
        id: user.id,
        username: user.username,
        is_admin: user.is_admin
    };

    if (req.xhr || req.headers.accept?.includes('application/json')) {
        return res.json({ success: true });
    }
    
    res.redirect('/admin');
});

/**
 * POST /admin/logout
 * Admin-Logout
 */
router.post('/admin/logout', (req, res) => {
    delete req.session.adminUser;
    
    if (req.xhr || req.headers.accept?.includes('application/json')) {
        return res.json({ success: true });
    }
    
    res.redirect('/admin/login');
});

// ============================================================================
// STATUS API
// ============================================================================

/**
 * GET /auth/status
 * Aktuellen Login-Status abrufen
 */
router.get('/auth/status', (req, res) => {
    const player = req.session?.player || req.user;
    const adminUser = req.session?.adminUser;

    res.json({
        loggedIn: !!player,
        player: player ? {
            steam_id: player.steam_id,
            nickname: player.nickname,
            elo: player.elo,
            status: player.status
        } : null,
        isAdmin: !!adminUser,
        steamAuthAvailable: isSteamAuthAvailable(),
        offlineMode: isOfflineMode()
    });
});

/**
 * GET /auth/check-steamid/:steamId
 * Prüft ob eine SteamID bereits registriert ist
 */
router.get('/auth/check-steamid/:steamId', (req, res) => {
    const { steamId } = req.params;
    
    if (!isValidSteamId64(steamId)) {
        return res.json({ valid: false, exists: false, error: 'Ungültige SteamID64' });
    }

    const player = queryOne('SELECT nickname, elo FROM players WHERE steam_id = ?', [steamId]);
    
    res.json({
        valid: true,
        exists: !!player,
        player: player ? { nickname: player.nickname, elo: player.elo } : null
    });
});

module.exports = router;
