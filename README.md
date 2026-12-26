# Serenity Garden – Belegung

Web-App für die Belegung von Serenity Villa, Garden Villa und Poolvilla in Stary Wielisław.
Läuft in jedem Browser, mit eigenem Login und Rollen (Admin, Rezeption, Reinigung).

- **Oberfläche:** `index.html`, `app.js`, `styles.css` (statische Dateien, kein Build nötig)
- **Daten und Login:** [Supabase](https://supabase.com) (Postgres-Datenbank mit Zugriffsregeln, Login per E-Mail)
- **Einladungen:** Supabase Edge Function `supabase/functions/invite-user`

## Rollen

| Rolle | Darf |
|---|---|
| Admin | alles, Benutzer einladen, Rollen ändern, sperren, Villen-Einstellungen |
| Rezeption | Buchungen anlegen, bearbeiten, löschen |
| Facility Management | Buchungen ansehen, Extras buchen und ändern, Aufgaben abhaken |
| Reinigung | Kalender und Buchungen ansehen, Aufgaben abhaken |

Die Regeln gelten in der Datenbank selbst (Row Level Security), nicht nur in der Oberfläche.
Überschneidungen, Puffertage (Serenity Villa und Poolvilla je 1 Tag) und die Personenzahl prüft die Datenbank bei jedem Speichern.

## Einrichtung (einmalig, etwa 30 Minuten)

### 1. Supabase-Projekt
1. Auf supabase.com ein kostenloses Konto und ein neues Projekt anlegen. Region: **Central EU (Frankfurt)** (DSGVO).
2. Im Projekt **SQL Editor** öffnen, den Inhalt von `supabase/schema.sql` einfügen und ausführen.
3. **Authentication > Sign In / Providers:** „Allow new users to sign up“ **ausschalten**. Neue Personen kommen nur per Einladung.

### 2. Erstes Admin-Konto
1. **Authentication > Users > Add user > Create new user:** eigene E-Mail und Passwort, „Auto Confirm User“ anhaken.
2. Im **SQL Editor** ausführen (E-Mail anpassen):
   ```sql
   update public.profiles set role = 'admin', name = 'Claudio' where email = 'ihre@email.de';
   ```

### 3. Einladungsfunktion
**Edge Functions > Deploy a new function > Via Editor**, Name `invite-user`, Inhalt von `supabase/functions/invite-user/index.ts` einfügen und deployen.
(Alternativ mit der Supabase CLI: `supabase functions deploy invite-user`.)

### 4. Schlüssel eintragen
In **Project Settings > API** die *Project URL* und den *anon public* Schlüssel kopieren und in `config.js` eintragen.
Den *service_role* Schlüssel nie in diese Datei schreiben.

### 5. Online stellen
Zum Beispiel mit Netlify (kostenlos): **Add new site > Import an existing project > GitHub >** dieses Repository.
Build command leer lassen, Publish directory `/`. Danach unter **Domain management** die eigene Domain verbinden.

### 6. Adresse in Supabase eintragen
**Authentication > URL Configuration:** Site URL und Redirect URL auf die Adresse der App setzen (z. B. `https://app.ihre-domain.pl`).
Sonst führen Einladungs- und Passwort-Links ins Leere.

## Datenbank-Erweiterungen

Neue Funktionen bringen manchmal ein SQL-Skript mit. Jedes Skript nur einmal im SQL Editor ausführen, in dieser Reihenfolge:

1. `supabase/schema.sql` – Grundlage (Villen, Buchungen, Benutzer)
2. `supabase/002_extras.sql` – Facility Management, Ressourcen (Sauna, Hot Pot, Jacuzzi, SPA Sauna), Extras und Aufgaben
3. `supabase/003_sprache.sql` – Sprache pro Benutzer (Deutsch/Polnisch)
4. `supabase/004_ical.sql` – Buchungen von Booking.com und Airbnb einlesen (dazu Edge Function `ical-sync` deployen)
5. `supabase/005_service_rechte.sql` – Rechte für die Server-Funktionen (nötig für den Abgleich)
6. `supabase/006_sperren.sql` – Sperren aus Booking.com von echten Buchungen unterscheiden
7. `supabase/007_export.sql` – Kalender der App für Booking.com und Airbnb (dazu Edge Function `ical-export` anlegen und dort „Verify JWT“ ausschalten, da die Plattformen ohne Anmeldung abrufen)

## Sprache

Die Oberfläche gibt es auf Deutsch und Polnisch. Der Admin legt die Sprache je Person im Reiter **Benutzer** fest. Mit **Vorschau auf Polnisch** sieht der Admin die App so, wie die Mitarbeiter sie sehen.
Übersetzungen stehen in `i18n.js`. Aufgaben-Vorlagen haben einen deutschen und einen polnischen Titel (Einstellungen).

## Als App auf dem Handy

Die Web-App lässt sich ohne App Store auf dem Startbildschirm installieren:

- **iPhone (Safari):** Teilen > Zum Home-Bildschirm > Hinzufügen
- **Android (Chrome):** Menü (drei Punkte) > Zum Startbildschirm hinzufügen > Installieren

Beim ersten Start in der installierten App einmal anmelden. Neue Versionen lädt die App selbst: beim Start und beim Zurückkehren aus dem Hintergrund.
Sie braucht Internet; ohne Verbindung erscheint ein Hinweis (`offline.html`, ausgeliefert von `sw.js`).
Name, Farben und Icons stehen in `manifest.webmanifest` und `icons/` (Vorlage: `icons/lotus.svg`).
Ein neues Icon immer unter neuem Dateinamen ablegen, sonst übernehmen installierte Apps es nicht zuverlässig.

## Hinweise
- Supabase verschickt E-Mails anfangs nur in kleiner Zahl pro Stunde. Für den Alltag unter **Authentication > Emails > SMTP Settings** einen eigenen Mailversand eintragen.
- Gesperrte Personen verlieren sofort jeden Zugriff; das Konto bleibt erhalten.
- Geplant: Abgleich der Kalender mit Booking.com und Airbnb (iCal), Gästekommunikation, Reinigungsplan.

## Booking.com und Airbnb

Die Edge Function `supabase/functions/ical-sync` liest die iCal-Kalender der Plattformen und legt Belegungen als Buchungen an (Herkunft „ical“).
Sie wird von der App beim Öffnen und alle 15 Minuten aufgerufen (höchstens alle 10 Minuten pro Kalender) und vom Admin mit „Jetzt abgleichen“.
Die Plattformen liefern über iCal nur Zeiträume, keine Namen oder Preise. Verschwindet eine Belegung aus dem Kalender, wird die Buchung storniert.
Überschneidungen mit eigenen Buchungen erscheinen in der Übersicht unter „Offene Punkte“.
