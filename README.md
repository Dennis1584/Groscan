# Groscan

Scan boodschappen thuis met je telefoon, houd je voorraad bij en vul je boodschappenlijst aan, voor Albert Heijn of een andere supermarkt.

## Wat het doet

- **Scannen**: live barcodescan in de browser. Kies wat er gebeurt: *Op lijst*, *In voorraad* of *Is op*.
- **Winkel kiezen**: Albert Heijn zet het direct op je echte AH-lijst. Jumbo, Lidl, Aldi, Plus, Dirk, Picnic en Overig krijgen een eigen lijst in de app (afvinken, delen via WhatsApp/kopiëren).
- **Voorraad**: + en − per product. Is iets op, dan zet de app het (als je dat aanzet) op de lijst van de winkel waar je het kocht.
- **Bonnetjes**: haalt je kassabonnen uit je AH-account. Eén tik zet de producten in je voorraad (statiegeld, tasjes en kortingen worden overgeslagen). Je ziet per bon de producten, kortingen en het totaal. Afgekorte bon-regels ("AH HALFV MELK") worden waar mogelijk omgezet naar het echte AH-product; lukt dat niet, dan kies je het juiste product zodra het op je AH-lijst moet.
- **Afgevinkt → naar voorraad**: wat je bij een andere winkel kocht, gaat met één knop je voorraad in.
- Barcode onbekend bij AH? Dan zoekt de app de naam op bij Open Food Facts.
- Installeerbaar op je beginscherm (PWA). Meerdere telefoons delen dezelfde voorraad via een QR-code (⚙︎ → Toon QR-code).

## Let op

Albert Heijn heeft **geen officiële publieke API**. Groscan gebruikt dezelfde onofficiële API als de AH-app. Die kan zonder waarschuwing veranderen of verzoeken van servers blokkeren, en het gebruik valt niet onder de voorwaarden van AH. Vooral het bonnetjes-deel verandert AH geregeld. Gebruik het alleen voor jezelf.

Andere supermarkten hebben geen bruikbare koppeling voor een boodschappenlijst, daarom zijn dat eigen lijsten in de app.

Je AH-wachtwoord komt nooit in de app: je logt in op login.ah.nl en de app krijgt alleen een sessiesleutel, die op je telefoon staat.

## Draaien

```bash
npm start            # http://localhost:3000, geen npm install nodig (Node 20+)
```

Docker (zoals Eurolisto):

```bash
docker build -t groscan .
docker run -p 3000:3000 -v groscan-data:/data groscan
```

- Voorraad, eigen lijsten en instellingen staan in `/data` (één JSON-bestand per huishouden). **Koppel een volume aan `/data`**, anders ben je ze kwijt bij een herstart.
- Health check: `/api/health`.
- Optioneel: zet `APP_KEY` om vreemden buiten te houden; vul dezelfde code in de app in onder ⚙︎.

## Koppelen met AH (eenmalig)

1. Open de app op je computer in Chrome of Edge, klik ⚙︎ en open van daaruit de AH-inlogpagina.
2. Open op die pagina de Console (Mac: ⌥⌘J, Windows: Ctrl+Shift+J) en log in.
3. Kopieer de rode regel `Failed to launch 'appie://login-exit?code=…'` en klik in Groscan op **Plak en koppel**.
4. Op je telefoon: zet Groscan eerst op je beginscherm en open hem daar. Klik op de computer op **Toon QR-code** en scan die in Groscan via ⚙︎ → **Scan QR-code**. De AH-koppeling verhuist dan naar je telefoon.

## Bekende beperkingen

- Als je een bezorgbestelling open hebt staan, kan AH nieuwe lijst-items in die bestelling zetten.
- Afvinken op de AH-lijst doe je in de AH-app.
- Herkent AH een bon-regel niet, dan zijn het gescande product en die regel twee aparte regels in je voorraad, tot je ze koppelt.
