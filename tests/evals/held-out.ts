/** Pages no prompt was written against. The briefs name the site and no rule, so the judge scores on its own terms. */
import type { Doc } from './corpus'
import { L } from './corpus'

const lang = (code: string, name: string, locale: string) => ({ code, name, locale: { LC_ALL: `${locale}.utf-8` } })
const X = {
  frCA: lang('fr', 'Français', 'fr_CA'),
  esMX: lang('es', 'Español', 'es_MX'),
  nlBE: lang('nl', 'Nederlands', 'nl_BE'),
  sv: lang('sv', 'Svenska', 'sv_SE'),
  tr: lang('tr', 'Türkçe', 'tr_TR'),
  ko: lang('ko', '한국어', 'ko_KR'),
  deAT: lang('de', 'Deutsch', 'de_AT'),
}

export const heldOut: Record<string, Doc> = {
  museum: {
    source: L.en,
    targets: [L.de, L.it, L.nl, X.frCA, X.sv],
    brief: 'The website of a museum of design: an exhibition page, its title, and the footer.',
    runs: [
      [
        ['headline', 'Chairs That Changed the World'],
        ['dates', 'April 12 – September 27, 2026'],
        ['intro', '<p>What makes a chair a classic? Walk among <strong>120 originals</strong>, from bentwood to 3D print, and take a seat where the sign says you may.</p>'],
        ['blocks.text', 'Plan your visit'],
        ['blocks.text', '<ul><li>Open Tuesday to Sunday, 10 am – 6 pm, Thursdays until 9 pm</li><li>Tickets: $18, free under 18</li><li>Last entry 45 minutes before we close</li></ul>'],
        ['blocks.caption', 'The museum’s stairwell, shot by Ines Albrecht'],
        ['blocks.quote', '<p>“I never wanted to design a chair. I wanted to design <em>sitting</em>.”</p>'],
        ['events.title', 'Draw with us'],
        ['events.text', 'Bring a pencil. We bring the paper, the coffee, and a very patient teacher.'],
        ['events.status', 'Sold out'],
        ['events.status', 'Few left'],
        ['newsletter.label', 'Your email address'],
        ['newsletter.button', 'Subscribe'],
        ['room', 'Hall 3, second floor'],
        ['collection.text', 'On loan from the Vitra Design Museum, Weil am Rhein.'],
        ['tags', 'furniture | modernism | family | free entry'],
      ],
      [['title', 'Chairs That Changed the World']],
      [['title', 'Support us']],
    ],
  },

  hotel: {
    source: L.de,
    targets: [L.enGB, L.it, X.esMX, X.nlBE, L.fr],
    address: 'formal',
    brief: 'The website of a family-run hotel in the Alps that addresses its guests formally: the rooms page, a house page in Markdown, and the page’s title.',
    runs: [
      [
        ['headline', 'Ankommen, durchatmen, bleiben'],
        ['intro', '<p>Seit 1931 führen wir unser Haus auf 1.450 Metern. Sie wachen mit Blick auf den Karwendel auf und frühstücken, bis der Tag Sie ruft.</p>'],
        ['rooms.name', 'Doppelzimmer Morgenrot'],
        ['rooms.facts', '24 m² · Balkon · Zirbenholz · ab 189 € pro Nacht'],
        ['rooms.text', 'Schlafen Sie unter Zirbenholz und lassen Sie die Balkontür offen: Nachts hören Sie nur den Bach.'],
        ['rooms.button', 'Verfügbarkeit prüfen'],
        ['rooms.status', 'Frei'],
        ['rooms.status', 'Belegt'],
        ['house', '## Gut zu wissen\n\n- Anreise ab **15 Uhr**, Abreise bis **11 Uhr**\n- Hunde sind willkommen (15 € pro Nacht)\n- Die Kurtaxe von 3,20 € zahlen Sie vor Ort\n\nFragen? [Schreiben Sie uns](mailto:hallo@hotel.example).'],
        ['offer', 'Wandern Sie drei Nächte lang von Hütte zu Hütte – das Gepäck bringen wir Ihnen nach.'],
        ['kitchen', '<p>Abends kocht Maria, was der Garten hergibt: Kaspressknödel, Forelle, Topfenstrudel. Vegetarisch? Sagen Sie es uns einfach beim Einchecken.</p>'],
      ],
      [['title', 'Zimmer und Preise']],
    ],
  },

  help: {
    source: L.en,
    targets: [L.de, X.deAT, X.tr, X.ko, L.es, L.pl],
    brief: 'The help center of a time-tracking app for small teams: an article, the labels around it, and its title.',
    runs: [
      [
        ['headline', 'Track time without thinking about it'],
        ['text', '<p>Click <strong>Start</strong> when you begin a task. Forgot to stop the timer? Open the entry, change the end time, and hit <kbd>Enter</kbd>.</p>'],
        ['text', 'Invite your team'],
        ['text', '<p>Go to <em>Settings → Members</em> and enter an email address. Each member sees only <a href="/help/roles">the projects you share with them</a>.</p>'],
        ['text', '### Export a report\n\n1. Pick a month\n2. Choose `CSV` or `PDF`\n3. We email you the file within a minute\n\n**Heads up:** reports count in your workspace’s time zone.'],
        ['faq.question', 'Can I undo a deleted entry?'],
        ['faq.answer', 'Yes, for 30 days. After that it’s gone for good.'],
        ['pricing.text', 'Free for up to 3 people, then $4.50 per seat and month.'],
        ['table[0][0]', 'Plan'],
        ['table[0][1]', 'Seats'],
        ['table[0][2]', 'Billing'],
        ['nav.prev', 'Back'],
        ['feedback.question', 'Did this help?'],
        ['timer.state', 'Running'],
        ['timer.state', 'Idle'],
        ['message', 'Hi {{ name }}, you logged {hours} hours last week.'],
      ],
      [['title', 'Getting your team on board']],
    ],
  },

  ngo: {
    source: L.fr,
    targets: [L.de, L.en, L.es, L.it],
    address: 'informal',
    brief: 'The website of a youth association that addresses teenagers informally: a call for volunteers and its title.',
    runs: [
      [
        ['headline', 'Viens planter la ville de demain'],
        ['intro', '<p>Tu as entre 14 et 20 ans et tu en as assez du béton ? Rejoins nos équipes du samedi : on sème, on arrose, on rigole.</p>'],
        ['text', '<p>Pas besoin d’avoir la main verte. <strong>On t’apprend tout</strong>, et on te prête les gants.</p>'],
        ['stats.value', '3 500 arbres'],
        ['stats.label', 'plantés depuis 2019'],
        ['practical', 'Rendez-vous à 9 h 30 devant la gare de Bruxelles-Midi. Prends une gourde et des chaussures qui ne craignent rien.'],
        ['quote', '« Je suis venue pour une heure, je suis restée trois ans. » – Lina, 17 ans'],
        ['button', 'Je m’inscris'],
        ['button', 'En savoir plus'],
        ['legal', 'Tu as moins de 16 ans ? Demande l’accord d’un parent avant de t’inscrire.'],
      ],
      [['title', 'Devenir bénévole']],
    ],
  },
}
