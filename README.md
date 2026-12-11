# ApexFit — Private iOS Fitness, PPL Gym Tracker & Garmin Personal API App

Eine 100% private, offline-fähige Progressive Web App (PWA) für dein iPhone. Alle Trainings-, Gesundheits- und Körperdaten werden ausschließlich lokal auf deinem iPhone (`IndexedDB`) gespeichert.

## Architektur & Datenschutz
- **Zero-Server-Datenhaltung:** Keine zentrale Datenbank, kein Tracking, keine Weitergabe deiner Daten.
- **Garmin Personal API + Zwift:** Da Zwift direkt mit Garmin verbunden ist, landen deine Zwift-Fahrten inklusive vollständiger `.FIT`-Dateien in Garmin Connect. Der integrierte Binary-FIT-Parser (`src/fit-parser.js`) extrahiert daraus hochauflösende Verläufe für **Herzfrequenz, Watt und Höhenmeter**.
- **Cloudflare Worker Tunnel (`worker/garmin-proxy.js`):** Hält deinen geheimen `GARMIN_PERSONAL_API_KEY` sicher auf dem Server, tauscht ihn automatisch alle 24 Stunden gegen ein Access-Token und schützt den Zugriff über deinen eigenen `APP_ACCESS_PIN`.

---

## Einrichtung in 4 Schritten

### Schritt 1: Garmin Personal API Key erstellen
1. Melde dich am Computer in **Garmin Connect Web** an.
2. Gehe zu **Kontoeinstellungen → Personal API Key** (`https://connect.garmin.com/app/settings/personalApiToken`).
3. Klicke auf **Create Key**, wähle die Gültigkeit (z. B. 1 Jahr) und kopiere den Schlüssel sofort (er wird nur einmal angezeigt).

### Schritt 2: Kostenlosen Cloudflare Worker deployen (3 Minuten)
1. Lege unter [dash.cloudflare.com](https://dash.cloudflare.com) einen kostenlosen Account an.
2. Erstelle unter **Workers & Pages → Create Worker** einen neuen Worker (z. B. `apexfit-garmin-proxy`).
3. Kopiere den Inhalt aus `worker/garmin-proxy.js` in den Worker-Editor und klicke auf **Deploy**.
4. Gehe im Worker auf **Settings → Variables and Secrets** und lege zwei verschlüsselte Secrets an:
   - `GARMIN_PERSONAL_API_KEY`: Dein kopierter Garmin-Schlüssel
   - `APP_ACCESS_PIN`: Ein von dir gewähltes Passwort für dein iPhone
5. Notiere dir deine Worker-URL (z. B. `https://apexfit-garmin-proxy.deinname.workers.dev`).

### Schritt 3: Webapp privat hosten & auf dem iPhone installieren
1. Lade den Inhalt dieses Ordners (ohne `worker/`) als privates Repository oder Projekt auf **Vercel**, **Cloudflare Pages** oder **GitHub Pages** hoch (alternativ kannst du die Seite zum Testen lokal im WLAN per `npx serve .` starten).
2. Öffne die URL auf deinem **iPhone in Safari**.
3. Tippe unten auf **Teilen (□↑) → Zum Home-Bildschirm**.
4. Starte **ApexFit** vom Home-Bildschirm (läuft nun im Vollbildmodus & komplett offline).

### Schritt 4: Garmin verbinden & Demo-Daten bereinigen
1. Tippe oben rechts in der App auf **⚙️ (Einstellungen)**.
2. Trage deine **Cloudflare Worker URL** und deinen **App-PIN** ein und speichere.
3. Klicke optional auf **„Demo-Daten löschen“** und tippe anschließend oben rechts auf **↻ Sync**.
