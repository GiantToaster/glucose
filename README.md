# Glucose

En egen dashboard för typ 1-diabetes med en FreeStyle Libre-sensor. Den hämtar värdena från LibreLinkUp varje minut
och visar kurvan med måltider, insulin och anteckningar. Varje måltid följs i fem timmar, eller tills nästa måltid
(start → topp, och en känning om det blev en), och veckan, månaden och året sammanfattas. Måltider loggas med egna ord i dashboarden
eller via en egen Telegram-bot. En lokal AI (Ollama) tolkar texten och svarar på frågor om datan, utan att något
lämnar hemmet. Skriver man `/pizza` till boten svarar den med hur många enheter man tog de senaste gångerna och hur
blodsockret gick; bara då, och i sammanfattningar man själv slagit på eller bett om, går glukosvärden via Telegram.

**Prova demon:** https://gianttoaster.github.io/glucose/ (en påhittad person, körs helt i webbläsaren, inget sparas).

Byggd med Claude Code som ett bidrag till SweClockers × ASUS ProArt (november 2026). Läs
[hur den byggdes](https://gianttoaster.github.io/glucose/journey.html), med alla nio versioner.

## Viktigt

Det här är ett informationsverktyg för eget bruk. Det ger **aldrig dosråd** och ersätter inte Libre-appen eller dess
larm. Frågar man hur mycket man ska ta svarar servern med ett fast nej, innan frågan når AI:n. Frågar man vad man har tagit
("Hur mycket insulin tog jag förra veckan?") räknar servern ut det ur loggen, utan AI. AI:n får aldrig se några doser, bara
glukosvärden, måltider och anteckningar, och en mening i dess svar som ändå nämner insulin eller vad man ska ta tas bort.
Den kontrollen bygger på ord och mönster och fångar inte allt. Lita aldrig på ett tal från AI:n som en dos.

Det man skriver med egna ord loggas direkt bara när allt är förstått. En rätt som aldrig har loggats, och en text som
"ska ta 4 enheter" eller "tog inte 4 enheter", får först en fråga med knapparna Log it och Don't log.

## Kör den

Node.js 18.17 eller senare, inga paket att installera. Två filer: `server.js` och `index.html`.

```bash
DEMO=1 node server.js     # påhittad person, ingen inloggning: http://localhost:3000
node server.js            # på riktigt: logga in med ett LibreLinkUp-konto
```

Under Settings finns export av värden, måltider och anteckningar som en Excel-fil, och LibreLinkUp-appens version. Den höjs av sig själv när
LibreLinkUp säger vilken version som krävs. Lägg gärna dashboarden på mobilens hemskärm, då får den en egen ikon.

Hur LibreLinkUp, Telegram och den lokala AI:n sätts upp står överst i `server.js`. Att köra den dygnet runt på en
Raspberry Pi står i [pi/README.md](pi/README.md). Lösenordet sparas aldrig på disk, och dina värden ligger i `data/`,
som aldrig följer med i git.

## Mappar

| | |
|---|---|
| `server.js`, `index.html` | Hela appen |
| `pi/` | Installation och uppdatering på en Raspberry Pi |
| `pc/` | Backup från Pi:n till datorn varje dag (`node pc/backup.js`), och starta Ollama dolt i Windows |
| `web/`, `docs/` | Webbdemon: `node web/build.js` bygger `docs/` (GitHub Pages). AI-svaren i demon spelas in med `web/record-ai.js` |
