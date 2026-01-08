# CS2 LAN Match System - Datenbankschema

## Übersicht

Das System verwendet SQLite mit `better-sqlite3`. Die Datenbank wird automatisch beim Start erstellt und mit Default-Werten befüllt.

## Entity-Relationship Diagramm

```
┌─────────────┐       ┌─────────────┐       ┌─────────────┐
│   servers   │       │   matches   │       │   players   │
├─────────────┤       ├─────────────┤       ├─────────────┤
│ id (PK)     │◄──────│ server_id   │   ┌──►│ steam_id(PK)│
│ serverIP    │       │ id (PK)     │   │   │ nickname    │
│ serverPort  │       │ status      │   │   │ elo         │
│ rconPassword│       │ map         │   │   │ status      │
│ name        │       │ team1_capt  │───┘   │ current_    │
└─────────────┘       │ team2_capt  │───────│  match_id   │
                      │ team1_score │       └─────────────┘
                      │ team2_score │              │
                      │ ...         │              │
                      └─────────────┘              │
                            │                      │
                            │                      │
              ┌─────────────┼─────────────┐       │
              │             │             │       │
              ▼             ▼             ▼       │
      ┌─────────────┐ ┌───────────┐ ┌────────────┴──┐
      │match_players│ │match_vetos│ │ elo_history   │
      ├─────────────┤ ├───────────┤ ├───────────────┤
      │ match_id    │ │ match_id  │ │ steam_id (FK) │
      │ steam_id    │ │ team      │ │ match_id (FK) │
      │ team        │ │ map_name  │ │ elo_before    │
      │ pick_order  │ │ action    │ │ elo_after     │
      │ kills/deaths│ │ veto_order│ │ elo_change    │
      └─────────────┘ └───────────┘ └───────────────┘

      ┌─────────────┐ ┌─────────────┐ ┌───────────────┐
      │  map_pool   │ │   config    │ │ chat_messages │
      ├─────────────┤ ├─────────────┤ ├───────────────┤
      │ map_name(PK)│ │ key (PK)    │ │ id (PK)       │
      │ display_name│ │ value       │ │ steam_id (FK) │
      │ enabled     │ │ description │ │ message       │
      │ sort_order  │ └─────────────┘ │ message_type  │
      └─────────────┘                 └───────────────┘
```

## Tabellen

### servers (bestehend, erweitert)

Speichert RCON-Verbindungsdaten zu CS2-Servern.

| Spalte       | Typ      | Constraints           | Beschreibung                    |
|--------------|----------|----------------------|--------------------------------|
| id           | INTEGER  | PRIMARY KEY AUTO     | Eindeutige Server-ID           |
| serverIP     | TEXT     | NOT NULL             | IP-Adresse des Servers         |
| serverPort   | INTEGER  | NOT NULL             | Port (Standard: 27015)         |
| rconPassword | TEXT     | NOT NULL             | RCON-Passwort                  |
| name         | TEXT     |                      | Anzeigename (optional)         |
| created_at   | DATETIME | DEFAULT CURRENT_TIME | Erstellungszeitpunkt           |

### users (bestehend, erweitert)

Admin-Benutzer für das Web-Panel.

| Spalte     | Typ      | Constraints           | Beschreibung                    |
|------------|----------|----------------------|--------------------------------|
| id         | INTEGER  | PRIMARY KEY AUTO     | Eindeutige User-ID             |
| username   | TEXT     | NOT NULL UNIQUE      | Benutzername                   |
| password   | TEXT     | NOT NULL             | bcrypt-Hash                    |
| is_admin   | INTEGER  | DEFAULT 0            | 1 = Admin-Rechte               |
| created_at | DATETIME | DEFAULT CURRENT_TIME | Erstellungszeitpunkt           |

### players (NEU)

Alle registrierten Spieler mit ELO und aktuellem Status.

| Spalte           | Typ      | Constraints           | Beschreibung                    |
|------------------|----------|----------------------|--------------------------------|
| steam_id         | TEXT     | PRIMARY KEY          | SteamID64 (17-stellig)         |
| nickname         | TEXT     | NOT NULL             | Anzeigename                    |
| elo              | INTEGER  | DEFAULT 1000         | Aktueller ELO-Wert             |
| status           | TEXT     | DEFAULT 'offline'    | offline/idle/ready/picking/in_match |
| current_match_id | INTEGER  | FK → matches         | Aktuelles Match (falls aktiv)  |
| last_seen        | DATETIME |                      | Letzter Aktivitätszeitpunkt    |
| created_at       | DATETIME | DEFAULT CURRENT_TIME | Registrierungszeitpunkt        |

**Status-Werte:**
- `offline` - Nicht verbunden
- `idle` - In Lobby, aber nicht ready
- `ready` - In Queue, wartet auf Match
- `picking` - Im Team-/Map-Pick
- `in_match` - Spielt aktiv

### matches (NEU)

Alle Matches mit Zustand und Ergebnis.

| Spalte                | Typ      | Constraints           | Beschreibung                    |
|-----------------------|----------|----------------------|--------------------------------|
| id                    | INTEGER  | PRIMARY KEY AUTO     | Eindeutige Match-ID            |
| server_id             | INTEGER  | FK → servers         | Zugewiesener Server            |
| status                | TEXT     | DEFAULT 'picking_teams' | Match-Status               |
| map                   | TEXT     |                      | Gewählte Map                   |
| team1_captain_steam_id| TEXT     | FK → players         | Captain Team 1                 |
| team2_captain_steam_id| TEXT     | FK → players         | Captain Team 2                 |
| team1_name            | TEXT     | DEFAULT 'Team 1'     | Name Team 1                    |
| team2_name            | TEXT     | DEFAULT 'Team 2'     | Name Team 2                    |
| team1_score           | INTEGER  | DEFAULT 0            | Rundensieg Team 1              |
| team2_score           | INTEGER  | DEFAULT 0            | Rundensieg Team 2              |
| team1_start_side      | TEXT     |                      | ct/t - Startseite Team 1       |
| veto_coin_winner      | INTEGER  |                      | 1 oder 2 - Münzwurf-Gewinner   |
| current_pick_team     | INTEGER  |                      | Welches Team gerade dran ist   |
| current_pick_number   | INTEGER  | DEFAULT 0            | Aktueller Pick (1-10)          |
| disconnect_steam_id   | TEXT     |                      | Disconnected Spieler           |
| disconnect_deadline   | DATETIME |                      | Reconnect-Deadline             |
| created_at            | DATETIME | DEFAULT CURRENT_TIME | Erstellungszeitpunkt           |
| started_at            | DATETIME |                      | Spielstart (nach Warmup)       |
| finished_at           | DATETIME |                      | Spielende                      |

**Status-Werte:**
- `picking_teams` - Captains wählen Spieler
- `picking_map` - Map-Veto läuft
- `warmup` - Server bereit, Warmup läuft
- `knife` - Knife-Runde
- `live` - Match läuft
- `paused` - Match pausiert
- `finished` - Match beendet
- `cancelled` - Match abgebrochen

### match_players (NEU)

Zuordnung von Spielern zu Matches und Teams.

| Spalte     | Typ      | Constraints           | Beschreibung                    |
|------------|----------|----------------------|--------------------------------|
| match_id   | INTEGER  | PK, FK → matches     | Match-Referenz                 |
| steam_id   | TEXT     | PK, FK → players     | Spieler-Referenz               |
| team       | INTEGER  |                      | 1 oder 2 (NULL = noch nicht gepickt) |
| pick_order | INTEGER  |                      | Reihenfolge des Picks (1-10)   |
| kills      | INTEGER  | DEFAULT 0            | Kills im Match                 |
| deaths     | INTEGER  | DEFAULT 0            | Deaths im Match                |
| assists    | INTEGER  | DEFAULT 0            | Assists im Match               |
| mvps       | INTEGER  | DEFAULT 0            | MVP-Sterne                     |
| score      | INTEGER  | DEFAULT 0            | Punkte (CSGO-Scoring)          |

### map_pool (NEU)

Verfügbare Maps für das Veto.

| Spalte       | Typ      | Constraints           | Beschreibung                    |
|--------------|----------|----------------------|--------------------------------|
| map_name     | TEXT     | PRIMARY KEY          | Technischer Name (de_mirage)   |
| display_name | TEXT     | NOT NULL             | Anzeigename (Mirage)           |
| image_url    | TEXT     |                      | Pfad zum Map-Bild              |
| enabled      | INTEGER  | DEFAULT 1            | 1 = aktiv, 0 = deaktiviert     |
| sort_order   | INTEGER  | DEFAULT 0            | Reihenfolge in der Anzeige     |

### match_vetos (NEU)

Protokoll aller Ban/Pick-Aktionen während des Map-Vetos.

| Spalte     | Typ      | Constraints           | Beschreibung                    |
|------------|----------|----------------------|--------------------------------|
| id         | INTEGER  | PRIMARY KEY AUTO     | Eindeutige ID                  |
| match_id   | INTEGER  | FK → matches         | Match-Referenz                 |
| team       | INTEGER  | NOT NULL             | 1 oder 2                       |
| map_name   | TEXT     | NOT NULL             | Betroffene Map                 |
| action     | TEXT     | NOT NULL             | ban/pick/side_ct/side_t        |
| veto_order | INTEGER  | NOT NULL             | Reihenfolge (1-7)              |
| created_at | DATETIME | DEFAULT CURRENT_TIME | Zeitpunkt der Aktion           |

### chat_messages (NEU)

Lobby-Chat Nachrichten.

| Spalte       | Typ      | Constraints           | Beschreibung                    |
|--------------|----------|----------------------|--------------------------------|
| id           | INTEGER  | PRIMARY KEY AUTO     | Eindeutige ID                  |
| steam_id     | TEXT     | FK → players         | Absender (NULL = System)       |
| nickname     | TEXT     | NOT NULL             | Anzeigename zum Zeitpunkt      |
| message      | TEXT     | NOT NULL             | Nachrichtentext                |
| message_type | TEXT     | DEFAULT 'chat'       | chat/system/match_start/match_end |
| created_at   | DATETIME | DEFAULT CURRENT_TIME | Zeitpunkt                      |

### config (NEU)

Key-Value Store für Systemeinstellungen.

| Spalte      | Typ      | Constraints           | Beschreibung                    |
|-------------|----------|----------------------|--------------------------------|
| key         | TEXT     | PRIMARY KEY          | Eindeutiger Schlüssel          |
| value       | TEXT     | NOT NULL             | Wert (als String)              |
| description | TEXT     |                      | Beschreibung für Admin-UI      |
| updated_at  | DATETIME | DEFAULT CURRENT_TIME | Letzte Änderung                |

**Standard-Config-Werte:**

| Key                    | Default | Beschreibung                              |
|------------------------|---------|-------------------------------------------|
| offline_mode           | false   | Steam-Login deaktivieren                  |
| elo_adjustment_enabled | true    | ELO nach Matches anpassen                 |
| auto_pick_enabled      | true    | Auto-Pick bei Timeout                     |
| auto_ban_enabled       | true    | Auto-Ban bei Timeout                      |
| default_elo            | 1000    | Standard-ELO für neue Spieler             |
| pick_timeout           | 30      | Sekunden für Pick/Ban                     |
| disconnect_timeout     | 60      | Sekunden Reconnect-Zeit                   |
| min_players_per_team   | 5       | Spieler pro Team                          |
| chat_history_limit     | 100     | Anzahl geladener Chat-Nachrichten         |

### queue_history (NEU)

Protokoll der Queue-Aktivitäten für Debugging.

| Spalte     | Typ      | Constraints           | Beschreibung                    |
|------------|----------|----------------------|--------------------------------|
| id         | INTEGER  | PRIMARY KEY AUTO     | Eindeutige ID                  |
| steam_id   | TEXT     | FK → players         | Spieler                        |
| action     | TEXT     | NOT NULL             | ready/unready/matched/timeout/disconnect |
| match_id   | INTEGER  | FK → matches         | Zugehöriges Match (optional)   |
| created_at | DATETIME | DEFAULT CURRENT_TIME | Zeitpunkt                      |

### elo_history (NEU)

Verlauf aller ELO-Änderungen.

| Spalte     | Typ      | Constraints           | Beschreibung                    |
|------------|----------|----------------------|--------------------------------|
| id         | INTEGER  | PRIMARY KEY AUTO     | Eindeutige ID                  |
| steam_id   | TEXT     | FK → players         | Spieler                        |
| match_id   | INTEGER  | FK → matches         | Match (optional, bei Import NULL) |
| elo_before | INTEGER  | NOT NULL             | ELO vor Änderung               |
| elo_after  | INTEGER  | NOT NULL             | ELO nach Änderung              |
| elo_change | INTEGER  | NOT NULL             | Differenz (+ oder -)           |
| reason     | TEXT     |                      | Grund (match_win/match_loss/admin_import) |
| created_at | DATETIME | DEFAULT CURRENT_TIME | Zeitpunkt                      |

## Indizes

Für optimale Query-Performance:

```sql
CREATE INDEX idx_players_status ON players(status);
CREATE INDEX idx_players_elo ON players(elo DESC);
CREATE INDEX idx_matches_status ON matches(status);
CREATE INDEX idx_matches_server ON matches(server_id);
CREATE INDEX idx_matches_created ON matches(created_at DESC);
CREATE INDEX idx_match_players_match ON match_players(match_id);
CREATE INDEX idx_match_players_steam ON match_players(steam_id);
CREATE INDEX idx_chat_created ON chat_messages(created_at DESC);
CREATE INDEX idx_elo_history_steam ON elo_history(steam_id);
CREATE INDEX idx_elo_history_match ON elo_history(match_id);
```

## Beispiel-Queries

### Alle Spieler in der Queue (Status = ready)

```sql
SELECT steam_id, nickname, elo 
FROM players 
WHERE status = 'ready' 
ORDER BY elo DESC;
```

### Aktive Matches mit Server-Info

```sql
SELECT 
    m.id, m.status, m.map, m.team1_score, m.team2_score,
    s.serverIP, s.serverPort, s.name as server_name,
    p1.nickname as captain1, p2.nickname as captain2
FROM matches m
LEFT JOIN servers s ON m.server_id = s.id
LEFT JOIN players p1 ON m.team1_captain_steam_id = p1.steam_id
LEFT JOIN players p2 ON m.team2_captain_steam_id = p2.steam_id
WHERE m.status NOT IN ('finished', 'cancelled')
ORDER BY m.created_at DESC;
```

### Spieler eines Matches mit Team-Zuordnung

```sql
SELECT 
    mp.team, mp.pick_order,
    p.steam_id, p.nickname, p.elo,
    mp.kills, mp.deaths, mp.assists
FROM match_players mp
JOIN players p ON mp.steam_id = p.steam_id
WHERE mp.match_id = ?
ORDER BY mp.team, mp.pick_order;
```

### Match-Historie mit Ergebnissen

```sql
SELECT 
    m.id, m.map, m.team1_name, m.team2_name,
    m.team1_score, m.team2_score,
    m.created_at, m.finished_at,
    GROUP_CONCAT(CASE WHEN mp.team = 1 THEN p.nickname END) as team1_players,
    GROUP_CONCAT(CASE WHEN mp.team = 2 THEN p.nickname END) as team2_players
FROM matches m
JOIN match_players mp ON m.id = mp.match_id
JOIN players p ON mp.steam_id = p.steam_id
WHERE m.status = 'finished'
GROUP BY m.id
ORDER BY m.finished_at DESC
LIMIT 20;
```

### ELO-Rangliste

```sql
SELECT 
    steam_id, nickname, elo,
    (SELECT COUNT(*) FROM match_players mp 
     JOIN matches m ON mp.match_id = m.id 
     WHERE mp.steam_id = p.steam_id AND m.status = 'finished') as matches_played
FROM players p
ORDER BY elo DESC;
```
