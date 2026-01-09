# CS2 LAN Match System

Ein vollständiges Match-Management-System für Counter-Strike 2 LAN-Partys mit automatischem Team-Draft, Map-Veto und ELO-Ranking.

![Node.js](https://img.shields.io/badge/Node.js-18+-green)
![License](https://img.shields.io/badge/License-MIT-blue)
![CS2](https://img.shields.io/badge/Game-Counter--Strike%202-orange)

> **Fork von [cs2-rcon-panel](https://github.com/shobhit-pathak/cs2-rcon-panel)** von [@shobhit-pathak](https://github.com/shobhit-pathak)
> 
> Dieses Projekt erweitert das ursprüngliche RCON-Panel um Queue-System, Team-Draft, Map-Veto, ELO-Ranking und ein vollständiges Match-Management für LAN-Partys.

## Features

- **Queue-System** - 10 Spieler queuen, Match startet automatisch
- **Team-Draft** - Captain-Modus mit 1-2-2-2-2-1 Pick-Reihenfolge
- **Map-Veto** - CS2 Premier System (Münzwurf → 6 Bans → Seitenwahl)
- **ELO-Ranking** - Automatische Skill-Bewertung nach jedem Match
- **RCON-Integration** - Direkte Server-Steuerung (Map wechseln, Pause, etc.)
- **Live-Dashboard** - Echtzeit-Übersicht aller Matches und Spieler
- **Match-History** - Komplette Statistiken und Spielerprofile
- **Admin-Panel** - Server-, Spieler- und Match-Verwaltung

## Screenshots

```
┌─────────────────────────────────────────────────────────┐
│  Dashboard    Lobby    Leaderboard    History    Admin  │
├─────────────────────────────────────────────────────────┤
│                                                         │
│   ┌─────────┐  ┌─────────┐  ┌─────────┐  ┌─────────┐   │
│   │ 12      │  │ 8       │  │ 2       │  │ 3/4     │   │
│   │ Online  │  │ Queue   │  │ Matches │  │ Server  │   │
│   └─────────┘  └─────────┘  └─────────┘  └─────────┘   │
│                                                         │
│   Live Matches                                          │
│   ┌───────────────────────────────────────────────┐    │
│   │ Match #42 - de_mirage                    LIVE │    │
│   │ Team Alpha  [13] : [10]  Team Beta            │    │
│   └───────────────────────────────────────────────┘    │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

## Installation

### Voraussetzungen

- Node.js 18+
- npm

### Quick Start

```bash
# Repository klonen
git clone https://github.com/kaispriestersbach/cs2-lan-match-system.git
cd cs2-lan-match-system

# Dependencies installieren
npm install

# Server starten
npm start
```

Öffne http://localhost:3000

### Admin-Login

- URL: `/admin/login`
- Benutzer: `admin`
- Passwort: `lanparty2026`

## Konfiguration

### Umgebungsvariablen (optional)

```bash
# .env Datei erstellen
PORT=3000
SESSION_SECRET=your-secret-key
STEAM_API_KEY=your-steam-api-key  # Für Steam-Login
```

### Steam-Authentifizierung

1. Steam API Key holen: https://steamcommunity.com/dev/apikey
2. Im Admin-Panel unter "Konfiguration" eintragen
3. Oder als Umgebungsvariable `STEAM_API_KEY` setzen

Ohne Steam API Key ist nur der Offline-Login verfügbar (gut für LAN-Partys ohne Internet).

## Projektstruktur

```
cs2-lan-match-system/
├── app.js              # Express-Server & Routing
├── db.js               # SQLite Datenbank
├── package.json
├── modules/
│   ├── auth.js         # Authentifizierung
│   ├── draft.js        # Team-Draft Logik
│   ├── elo.js          # ELO-Berechnung
│   ├── queue.js        # Queue-Management
│   ├── rcon.js         # RCON-Protokoll
│   ├── veto.js         # Map-Veto Logik
│   └── websocket.js    # WebSocket-Events
├── routes/
│   ├── admin.js        # Admin-Panel Routes
│   ├── auth.js         # Login/Logout
│   ├── dashboard.js    # Dashboard & Leaderboard
│   ├── history.js      # Match-History
│   ├── match.js        # Match-Ansichten
│   └── server.js       # Server-API
├── views/
│   ├── admin/          # Admin-Panel Views
│   ├── match/          # Draft, Veto, Live, Result
│   └── ...             # Weitere Views
├── public/             # Statische Dateien
├── tests/              # Test-Suites
└── docs/               # Dokumentation
```

## Match-Ablauf

```
1. QUEUE
   └─> 10 Spieler joinen die Queue

2. DRAFT (1-2-2-2-2-1)
   └─> Höchster ELO = Captain Team 1
   └─> Zweithöchster ELO = Captain Team 2
   └─> Captains picken abwechselnd

3. VETO (CS2 Premier)
   └─> Münzwurf bestimmt wer startet
   └─> 6 Maps werden gebannt (abwechselnd)
   └─> Verlierer des Münzwurfs wählt Seite

4. MATCH
   └─> Server wird konfiguriert (RCON)
   └─> Warmup → Knife Round → Live

5. ERGEBNIS
   └─> ELO-Berechnung
   └─> Statistiken speichern
```

## RCON-Integration

Das System kann CS2-Server direkt steuern:

```javascript
// Server im Admin-Panel hinzufügen:
Name: CS2 Server 1
Host: 192.168.1.100
Port: 27015
RCON Password: your_rcon_password
GOTV Port: 27020 (optional)
```

### Unterstützte Befehle

- Map wechseln
- Match starten/pausieren
- Spieler kicken
- Server-Nachrichten senden
- Status abfragen

## API-Endpoints

### Öffentlich

| Endpoint | Beschreibung |
|----------|--------------|
| `GET /dashboard` | Live-Dashboard |
| `GET /leaderboard` | ELO-Rangliste |
| `GET /history` | Match-History |
| `GET /player/:steamId` | Spieler-Profil |

### Authentifiziert

| Endpoint | Beschreibung |
|----------|--------------|
| `GET /lobby` | Lobby mit Chat & Queue |
| `POST /api/queue/join` | Queue beitreten |
| `POST /api/queue/leave` | Queue verlassen |

### Admin

| Endpoint | Beschreibung |
|----------|--------------|
| `GET /admin` | Admin-Dashboard |
| `GET /admin/servers` | Server-Verwaltung |
| `GET /admin/players` | Spieler-Verwaltung |
| `GET /admin/matches` | Match-Verwaltung |
| `GET /admin/config` | System-Konfiguration |

## WebSocket-Events

```javascript
// Client → Server
socket.emit('queue:join');
socket.emit('queue:leave');
socket.emit('chat:message', { message: 'Hello!' });
socket.emit('draft:pick', { odref: 'STEAM_ID' });
socket.emit('veto:ban', { map: 'de_dust2' });

// Server → Client
socket.on('queue:update', (data) => {});
socket.on('match:created', (data) => {});
socket.on('draft:update', (data) => {});
socket.on('veto:update', (data) => {});
socket.on('match:scoreUpdate', (data) => {});
```

## ELO-System

- **Start-ELO:** 1000
- **K-Faktor:** 32 (konfigurierbar)
- **Minimum:** 100

Berechnung basiert auf:
- Team-Durchschnitts-ELO
- Erwartete Gewinnwahrscheinlichkeit
- Tatsächliches Ergebnis

## Tests

```bash
# Alle Tests ausführen
npm test

# Einzelne Tests
npm run test:db
npm run test:auth
npm run test:queue
npm run test:draft
npm run test:veto
npm run test:rcon
npm run test:history
```

## Deployment

### Plesk / Node.js Hosting

1. Dateien hochladen
2. Einstellungen:
   - **Anwendungsstamm:** `/httpdocs/node/cs2-lan-match-system`
   - **Dokumentenstamm:** `/httpdocs/node/cs2-lan-match-system/public`
   - **Startdatei:** `app.js`
3. `npm install` ausführen
4. Anwendung starten

### Docker (optional)

```dockerfile
FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --production
COPY . .
EXPOSE 3000
CMD ["node", "app.js"]
```

## Lizenz

MIT License - siehe [LICENSE](LICENSE)

## Credits

- **Original-Projekt:** [cs2-rcon-panel](https://github.com/shobhit-pathak/cs2-rcon-panel) von [@shobhit-pathak](https://github.com/shobhit-pathak)
- **Erweiterungen:** Queue-System, Team-Draft, Map-Veto, ELO-Ranking, Match-History, Admin-Panel

## Beitragen

Pull Requests sind willkommen! Für größere Änderungen bitte zuerst ein Issue erstellen.

## Support

- Issues: GitHub Issues
- Wiki: GitHub Wiki

---

Made with ❤️ for LAN-Partys by Kai Spriestersbach and Claude Code
