/**
 * CS2 LAN Match System - Main Application
 */

const express = require('express');
const session = require('express-session');
const path = require('path');
const http = require('http');

// Express App erstellen
const app = express();
const server = http.createServer(app);

// Konfiguration
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || 'cs2-lan-match-system-secret-key-change-in-production';
const STEAM_API_KEY = process.env.STEAM_API_KEY || '';
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

// ============================================================================
// MIDDLEWARE
// ============================================================================

// Body Parser
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static Files
app.use(express.static(path.join(__dirname, 'public')));

// Session
const sessionMiddleware = session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        secure: false, // Auf true setzen wenn HTTPS
        maxAge: 24 * 60 * 60 * 1000 // 24 Stunden
    }
});
app.use(sessionMiddleware);

// View Engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// ============================================================================
// DATENBANK INITIALISIEREN
// ============================================================================

const { initDatabase, getConfigBool } = require('./db');

// ============================================================================
// PASSPORT / AUTH INITIALISIEREN
// ============================================================================

const { initPassport, passport, getPlayer } = require('./modules/auth');

// Passport initialisieren
initPassport(BASE_URL, STEAM_API_KEY);
app.use(passport.initialize());
app.use(passport.session());

// ============================================================================
// WEBSOCKET INITIALISIEREN
// ============================================================================

const { initWebSocket } = require('./modules/websocket');

// ============================================================================
// GLOBALE TEMPLATE VARIABLEN
// ============================================================================

app.use((req, res, next) => {
    // User-Info für alle Templates verfügbar machen
    res.locals.currentPlayer = req.session?.player || req.user || null;
    res.locals.isAdmin = !!req.session?.adminUser;
    next();
});

// ============================================================================
// ROUTES
// ============================================================================

// Auth Routes
const authRoutes = require('./routes/auth');
app.use('/', authRoutes);

// Match Routes
const matchRoutes = require('./routes/match');
app.use('/', matchRoutes);

// Server Routes (RCON)
const serverRoutes = require('./routes/server');
app.use('/', serverRoutes);

// Dashboard Routes
const dashboardRoutes = require('./routes/dashboard');
app.use('/', dashboardRoutes);

// History Routes
const historyRoutes = require('./routes/history');
app.use('/', historyRoutes);

// Admin Routes
const adminRoutes = require('./routes/admin');
app.use('/', adminRoutes);

// Startseite - Redirect zu Dashboard
app.get('/', (req, res) => {
    res.redirect('/dashboard');
});

// Lobby
app.get('/lobby', (req, res) => {
    if (!req.session?.player && !req.user) {
        return res.redirect('/login');
    }
    
    const sessionPlayer = req.session?.player || req.user;
    // Aktuellen Status aus DB holen
    const player = getPlayer(sessionPlayer.steam_id) || sessionPlayer;
    
    res.render('lobby', {
        title: 'Lobby',
        player: player
    });
});

// ============================================================================
// ERROR HANDLING
// ============================================================================

// 404
app.use((req, res) => {
    res.status(404).render('error', {
        title: 'Seite nicht gefunden',
        message: 'Die angeforderte Seite existiert nicht.'
    });
});

// Error Handler
app.use((err, req, res, next) => {
    console.error('Error:', err);
    res.status(500).render('error', {
        title: 'Fehler',
        message: 'Ein interner Fehler ist aufgetreten.'
    });
});

// ============================================================================
// SERVER STARTEN
// ============================================================================

async function startServer() {
    try {
        // Datenbank initialisieren
        console.log('Initialisiere Datenbank...');
        await initDatabase();
        
        // WebSocket initialisieren
        console.log('Initialisiere WebSocket...');
        initWebSocket(server);
        
        // Server starten
        server.listen(PORT, () => {
            console.log('');
            console.log('╔════════════════════════════════════════════════════════════╗');
            console.log('║           CS2 LAN Match System gestartet                   ║');
            console.log('╠════════════════════════════════════════════════════════════╣');
            console.log(`║  URL:        ${BASE_URL.padEnd(43)}║`);
            console.log(`║  Port:       ${String(PORT).padEnd(43)}║`);
            console.log(`║  Steam Auth: ${(STEAM_API_KEY ? 'Aktiviert' : 'Nicht konfiguriert').padEnd(43)}║`);
            console.log('╠════════════════════════════════════════════════════════════╣');
            console.log('║  Admin Login: /admin/login                                 ║');
            console.log('║  Standard:    admin / lanparty2024                         ║');
            console.log('╚════════════════════════════════════════════════════════════╝');
            console.log('');
        });
    } catch (err) {
        console.error('Fehler beim Starten:', err);
        process.exit(1);
    }
}

startServer();

module.exports = { app, server };
