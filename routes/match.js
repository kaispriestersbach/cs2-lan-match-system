/**
 * CS2 LAN Match System - Match Routes
 * 
 * Routen für Match-Verwaltung, Draft und Veto
 */

const express = require('express');
const router = express.Router();

const { queryOne, queryAll } = require('../db');
const { isAuthenticated, getPlayer } = require('../modules/auth');
const { 
    getMatch, 
    getMatchPlayers, 
    getDraftState,
    isCaptain,
    getCaptainTeam 
} = require('../modules/draft');
const { getVetoState } = require('../modules/veto');

// ============================================================================
// MATCH ÜBERSICHT
// ============================================================================

/**
 * GET /match/:id
 * Match-Übersicht / Router zur aktuellen Phase
 */
router.get('/match/:id', isAuthenticated, (req, res) => {
    const matchId = parseInt(req.params.id);
    const player = req.session?.player || req.user;

    const match = getMatch(matchId);
    if (!match) {
        return res.status(404).render('error', {
            title: 'Match nicht gefunden',
            message: 'Das angeforderte Match existiert nicht.'
        });
    }

    // Prüfen ob Spieler Teil des Matches ist
    const matchPlayer = queryOne(
        'SELECT * FROM match_players WHERE match_id = ? AND steam_id = ?',
        [matchId, player.steam_id]
    );

    if (!matchPlayer) {
        return res.status(403).render('error', {
            title: 'Zugriff verweigert',
            message: 'Du bist nicht Teil dieses Matches.'
        });
    }

    // Je nach Status zur richtigen Seite weiterleiten
    switch (match.status) {
        case 'picking_teams':
            return res.redirect(`/match/${matchId}/draft`);
        case 'picking_map':
            return res.redirect(`/match/${matchId}/veto`);
        case 'warmup':
        case 'knife':
        case 'live':
        case 'paused':
            return res.redirect(`/match/${matchId}/live`);
        case 'finished':
            return res.redirect(`/match/${matchId}/result`);
        default:
            return res.redirect(`/match/${matchId}/draft`);
    }
});

// ============================================================================
// DRAFT PHASE
// ============================================================================

/**
 * GET /match/:id/draft
 * Draft-Seite für Team-Picking
 */
router.get('/match/:id/draft', isAuthenticated, (req, res) => {
    const matchId = parseInt(req.params.id);
    const player = req.session?.player || req.user;

    const match = getMatch(matchId);
    if (!match) {
        return res.status(404).render('error', {
            title: 'Match nicht gefunden',
            message: 'Das angeforderte Match existiert nicht.'
        });
    }

    // Prüfen ob Spieler Teil des Matches ist
    const matchPlayer = queryOne(
        'SELECT * FROM match_players WHERE match_id = ? AND steam_id = ?',
        [matchId, player.steam_id]
    );

    if (!matchPlayer) {
        return res.status(403).render('error', {
            title: 'Zugriff verweigert',
            message: 'Du bist nicht Teil dieses Matches.'
        });
    }

    // Draft-State holen
    const draftState = getDraftState(matchId);

    // Spieler-Rolle bestimmen
    const playerIsCaptain = isCaptain(matchId, player.steam_id);
    const playerTeam = matchPlayer.team || getCaptainTeam(matchId, player.steam_id);
    const isCurrentPicker = playerIsCaptain && 
        getCaptainTeam(matchId, player.steam_id) === match.current_pick_team;

    res.render('match/draft', {
        title: `Draft - Match #${matchId}`,
        match: match,
        matchId: matchId,
        player: player,
        draftState: draftState,
        playerIsCaptain: playerIsCaptain,
        playerTeam: playerTeam,
        isCurrentPicker: isCurrentPicker
    });
});

// ============================================================================
// VETO PHASE
// ============================================================================

/**
 * GET /match/:id/veto
 * Veto-Seite für Map-Auswahl
 */
router.get('/match/:id/veto', isAuthenticated, (req, res) => {
    const matchId = parseInt(req.params.id);
    const player = req.session?.player || req.user;

    const match = getMatch(matchId);
    if (!match) {
        return res.status(404).render('error', {
            title: 'Match nicht gefunden',
            message: 'Das angeforderte Match existiert nicht.'
        });
    }

    // Prüfen ob Spieler Teil des Matches ist
    const matchPlayer = queryOne(
        'SELECT * FROM match_players WHERE match_id = ? AND steam_id = ?',
        [matchId, player.steam_id]
    );

    if (!matchPlayer) {
        return res.status(403).render('error', {
            title: 'Zugriff verweigert',
            message: 'Du bist nicht Teil dieses Matches.'
        });
    }

    // Veto-State holen
    const vetoState = getVetoState(matchId);

    // Spieler-Rolle bestimmen
    const playerIsCaptain = isCaptain(matchId, player.steam_id);
    const playerTeam = matchPlayer.team || getCaptainTeam(matchId, player.steam_id);

    res.render('match/veto', {
        title: `Map Veto - Match #${matchId}`,
        match: match,
        matchId: matchId,
        player: player,
        vetoState: vetoState,
        playerIsCaptain: playerIsCaptain,
        playerTeam: playerTeam
    });
});

// ============================================================================
// LIVE MATCH
// ============================================================================

/**
 * GET /match/:id/live
 * Live-Match-Ansicht
 */
router.get('/match/:id/live', isAuthenticated, (req, res) => {
    const matchId = parseInt(req.params.id);
    const player = req.session?.player || req.user;
    const user = req.session?.user;

    const match = getMatch(matchId);
    if (!match) {
        return res.status(404).render('error', {
            title: 'Match nicht gefunden',
            message: 'Das angeforderte Match existiert nicht.'
        });
    }

    // Spieler des Matches
    const players = getMatchPlayers(matchId);

    // Server-Info
    let server = null;
    if (match.server_id) {
        const { getServer } = require('../modules/rcon');
        server = getServer(match.server_id);
    }

    // Admin-Status
    const isAdmin = user?.is_admin || false;

    res.render('match/live', {
        title: `Live - Match #${matchId}`,
        match: match,
        matchId: matchId,
        player: player,
        players: players,
        server: server,
        isAdmin: isAdmin
    });
});

// ============================================================================
// MATCH RESULT
// ============================================================================

/**
 * GET /match/:id/result
 * Match-Ergebnis-Ansicht
 */
router.get('/match/:id/result', isAuthenticated, (req, res) => {
    const matchId = parseInt(req.params.id);
    const player = req.session?.player || req.user;

    const match = getMatch(matchId);
    if (!match) {
        return res.status(404).render('error', {
            title: 'Match nicht gefunden',
            message: 'Das angeforderte Match existiert nicht.'
        });
    }

    const players = getMatchPlayers(matchId);

    // Gewinner bestimmen
    let winner = null;
    if (match.team1_score > match.team2_score) {
        winner = { team: 1, name: match.team1_name };
    } else if (match.team2_score > match.team1_score) {
        winner = { team: 2, name: match.team2_name };
    }

    res.render('match/result', {
        title: `Ergebnis - Match #${matchId}`,
        match: match,
        matchId: matchId,
        player: player,
        players: players,
        winner: winner
    });
});

// ============================================================================
// API ENDPOINTS
// ============================================================================

/**
 * GET /api/match/:id
 * Match-Daten als JSON
 */
router.get('/api/match/:id', isAuthenticated, (req, res) => {
    const matchId = parseInt(req.params.id);
    
    const match = getMatch(matchId);
    if (!match) {
        return res.status(404).json({ success: false, error: 'Match nicht gefunden' });
    }

    const players = getMatchPlayers(matchId);

    res.json({
        success: true,
        match: match,
        players: players
    });
});

/**
 * GET /api/match/:id/draft
 * Draft-State als JSON
 */
router.get('/api/match/:id/draft', isAuthenticated, (req, res) => {
    const matchId = parseInt(req.params.id);
    
    const draftState = getDraftState(matchId);
    if (!draftState) {
        return res.status(404).json({ success: false, error: 'Match nicht gefunden' });
    }

    res.json({
        success: true,
        draft: draftState
    });
});

module.exports = router;
