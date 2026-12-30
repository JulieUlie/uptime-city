// Friedensdaal speaks Pennsylvania Dutch (Deitsch). While that map is played, every word on screen is Deitsch
// and the look is plain: quilt colours, stitched edges. Pick another city and everything goes back to English.
//
// Two layers do this:
//   1. game data (building, resource, integration… names) is swapped in place, so every panel that reads it
//      shows the Deitsch names without knowing about this file;
//   2. a small live translator turns the remaining English text nodes and labels (HUD, buttons, toasts, the
//      city log, error messages) into Deitsch as they appear, and remembers the English to put it back.
import { BUILDINGS, RESOURCES, INTEGRATIONS, SYSTEMS, TRIGGERS, ACTIONS, DISASTERS, INCIDENTS, SERVICES, GOALS } from './config.js';
import { MAPS } from './maps.js';
import { ICONS } from './ui.js';

let on = false;
export const isAmish = () => on;

// ---------- 1 · game data ----------
const DATA = [
  [BUILDINGS, {
    gable: { name: 'Bauerehaus', desc: 'En weiss Bauerehaus mit griene Rolllaade. 12 Leit wuhne do un bezaahle Schteier.' },
    brown: { name: 'Grossdaadi-Haus', desc: 'En grosses Haus mit eme Grossdaadi-Haus draa, fer die Grosseldre. 24 Leit.' },
    solar: { name: 'Sunnedach', desc: '+8 Graft am Daag, +2 in der Nacht. (Ya, mir hen aa Sunnebledder.)' },
    lamp: { name: 'Laddernposchde', desc: 'En Ladder uff eme hoche Poschde (Weit 4). Was ken Laddernschein hot, schafft nur halwer.' },
    quarry: { name: 'Dreschscheier', desc: 'Drescht der Weeze vun de Felder.' },
    copper: { name: 'Saagmill', desc: 'Saagt Holz aus em Busch.' },
    frituur: { name: 'Boi-Schtand', desc: 'Schoofly-Boi un Fasnachtskuche! Bringt Geld vun de Leit.' },
    deli: { name: 'Eppelbudder-Schtand', desc: 'Eppelbudder, frisch Brot un Kaffi an der Schtrooss.' },
    polymer: { name: 'Millichhaus', desc: 'Do werre die Kieh gemolke, Mariye un Owed.' },
    fab: { name: 'Schreinerschap', desc: 'Macht aus Sach ebbes Neies. Jede Schreinerschap schafft 50% schneller.' },
    wind: { name: 'Windraad', desc: 'Immer +6 Graft, Daag un Nacht.' },
    dc: { name: 'Grossi Hoischeier', desc: 'En grossi rodi Scheier mit zwee Silos. +10 Kopprechne.' },
    sky: { name: 'Silo-Paar', desc: 'Zwee hohe Silos un en Fuddermill. Bringt viel Geld.' },
    smart: { name: 'Grossfamilie-Hof', desc: '90 Leit, drei Gnerazione unner eem Dach.' },
    station: { name: 'Vendu-Halle', desc: 'Die grossi Verschteegering. +15 Freed im ganze Daal.' },
    cathedral: { name: 'Gmeehaus', desc: 'En eefaches weisses Haus fer die Gmee, ohne Tarm. +12 Freed.' },
    plant: { name: 'Grossi Wassermill', desc: '+40 Graft. Es Wasserraad dreht die ganz Nacht.' },
    park: { name: 'Obschtgaarde', desc: 'Eppelbeem un en Leeder. +2 Freed.' },
  }],
  [RESOURCES, {
    silicon: { name: 'Weeze', icon: '🌾' }, copper: { name: 'Holz', icon: '🪵' }, polymer: { name: 'Millich', icon: '🥛' },
    wire: { name: 'Bord', icon: '🪚' }, chip: { name: 'Mehl', icon: '🥣' }, sensor: { name: 'Budder', icon: '🧈' },
    board: { name: 'Schtul', icon: '🪑' }, iot: { name: 'Debbich', icon: '🧵' }, rack: { name: 'Buggy', icon: '🛞' },
  }],
  [SYSTEMS, {
    grid: { name: 'Gaulschtall', icon: '🐴' }, iotHub: { name: 'Laddernhaus', icon: '🏮' }, erp: { name: 'Schreinerei', icon: '🪚' },
    market: { name: 'Marrick', icon: '🧺' }, bank: { name: 'Geldkischt', icon: '💰' }, siem: { name: 'Wachthaus', icon: '🔔' }, city: { name: 'Gmeehaus', icon: '🏠' },
  }],
  [DISASTERS, {
    fire: { name: 'Feier', desc: 'Es Feier schpringt vun Scheier zu Scheier.' },
    storm: { name: 'Schtarm', desc: 'Arig viel Wind blost durch die Nochberschaft.' },
    flood: { name: 'Hochwasser', desc: 'Die Grick laaft iwwer. Trefft nur was am Wasser schteht.' },
    quake: { name: 'Erdbewe', desc: 'Die Erd schiddelt sich weit rum.' },
    drone: { name: 'Absturz', desc: 'Ebbes fallt vum Himmel.' },
    aliens: { name: 'Fremme vum Himmel', desc: 'Fliegende Deller zappe ganze Hef un nemme en paar Leit mit nuff.' },
  }],
  [SERVICES, {
    pow: { name: 'Graft' }, net: { name: 'Laddernschein', icon: '🏮' }, res: { name: 'Heiser', icon: '🏡' },
    com: { name: 'Schtende', icon: '🥧' }, ind: { name: 'Mills un Schaps', icon: '🌾' }, dc: { name: 'Hoischeiere', icon: '🐄' },
  }],
  [TRIGGERS, {
    priceAbove: { label: 'Preis vun {res} >' }, priceBelow: { label: 'Preis vun {res} <' }, stockAbove: { label: 'Vorrat vun {res} >' },
    stockBelow: { label: 'Vorrat vun {res} <' }, cashBelow: { label: 'Geldkischt <' }, cashAbove: { label: 'Geldkischt >' },
    powerLow: { label: 'Graft <' }, incident: { label: 'es gebt Druwwel' }, everyDay: { label: 'en neier Daag fangt aa' },
  }],
  [ACTIONS, {
    sellAll: { label: 'all {res} verkaafe' }, sellHalf: { label: 'halwer {res} verkaafe' }, buy: { label: '5 {res} kaafe' },
    craft: { label: 'en {recipe} mache' }, taxUp: { label: 'Schteier 1% nuff' }, taxDown: { label: 'Schteier 1% runner' }, patch: { label: 'all Druwwel flicke' },
  }],
  [ICONS, {
    lamp: '🏮', quarry: '🌾', copper: '🪵', frituur: '🥧', deli: '🍯', polymer: '🥛', fab: '🪚', dc: '🐄', sky: '🌽', smart: '🏡',
    station: '🔨', cathedral: '🏠', plant: '🌊', park: '🍎', gable: '🏡', brown: '🏘️',
    vendu: '🔨', schulhaus: '🔔', mill: '🌊', grossscheier: '🐄', schmitt: '⚒️', farmhouse: '🏡', bankbarn: '🐄', corncrib: '🌽', dawdihaus: '🏠', tobacco: '🍂', schop: '🔧',
    p_quilting: '🧵', p_laundry: '👗', p_barnraising: '🔨', p_stand: '🥧', p_windpump: '🌬️', p_haystack: '🌾', p_garden: '🥕',
  }],
];
const LIST = [
  [INTEGRATIONS, {
    smartMeter: { name: 'Graft zehle', desc: 'Graft-Verbrauch −20%.' },
    payGw: { name: 'Geldkischt am Schtand', desc: 'Die Schtende verdiene +25%.' },
    erpSync: { name: 'Schreinerschap-Planning', desc: 'Was gmacht werd +30%.' },
    erpMarket: { name: 'Marrick-Bericht', desc: 'Verkaafpreise +15%.' },
    siemCore: { name: 'Nochbere halde Wacht', desc: 'Druwwel −60%.' },
    autoRemed: { name: 'Nochbere helfe', desc: 'Druwwel flicke sich selwer nooch 3 Schtund, fer der halwe Preis.' },
    treasury: { name: 'Schparkischt', desc: 'Die Geldkischt kriegt 0.5% Zins am Daag.' },
    gridBal: { name: 'Graft verdeele', desc: 'Doppelt Sunn in der Nacht, +10% Graft.' },
  }],
  [GOALS, {
    signal: { icon: '🏮', name: 'En Laddernposchde aamache', hint: 'En Laddernposchde braucht Graft: bau aa en Sunnedach.' },
    pop50: { icon: '🏡', name: 'Blatz fer 50 Leit', hint: 'In eme Bauerehaus wuhne 12 Leit.' },
    night: { name: 'Die ganz Nacht Licht halde', hint: 'Vun 20:00 bis 07:00 immer Graft, mit fimf Gebeier. Sunnedecher gewwe nachts net viel.' },
    craft: { name: 'Es erscht Schtick mache', hint: 'Bau en Schreinerschap un geh uff Mache.' },
    sales: { name: 'Fer €500 uffm Marrick verkaafe', hint: 'Weeze, Holz un was du machscht, alles zehlt.' },
    pop150: { name: '150 Leit im Daal', hint: 'Im Grossdaadi-Haus is Blatz fer zwee mol so viel Leit.' },
    rule: { name: 'En Regel schaffe losse', hint: 'Mach en Regel unner Vun selwer un waart bis sie laaft.' },
    day99: { name: 'En Daag mit 99% Uptime', hint: 'Fimf Gebeier odder meh, un schier nix kaputt. Flick schnell.' },
    fix5: { name: '5 mol Druwwel flicke', hint: 'Was vun selwer gflickt werd, zehlt aa.' },
    integ1: { name: 'Die erscht Nochberhilf', hint: 'Unner Nochberhilf schteht was jedes braucht.' },
    hub: { icon: '🐄', name: 'En Grossi Hoischeier baue', hint: 'Do brauchscht en Buggy aus der Schreinerschap.' },
    pop500: { icon: '🏘️', name: '500 Leit im Daal', hint: 'Uff eme Grossfamilie-Hof wuhne 90 Leit.' },
    streak5: { name: 'Fimf Daag noochenanner 99%', hint: 'Nochbere uff der Wacht un en Regel fer flicke helfe viel.' },
    integ4: { name: '4 mol Nochberhilf uff eemol', hint: 'Bau Grossi Hoischeiere fer meh Kopprechne.' },
    pop1000: { icon: '🌾', name: '1,000 Leit im Daal', hint: 'Die Grossi Wassermill gebt Graft die ganz Nacht.' },
    streak14: { name: 'Zwee Woche noochenanner 99%', hint: 'En Daal wu nie schtill schteht.' },
  }],
  [INCIDENTS, {
    ddos: { name: 'Wesbenescht', icon: '🐝' }, outage: { name: 'Verlore Hufeise', icon: '🧲' },
    ransom: { name: 'Fux im Hinkelschtall', icon: '🦊' }, bug: { name: 'Kewwer im Weeze', icon: '🐞' },
  }],
];
const saved = new Map();   // object -> its English fields, so switching back restores them exactly
function swapData(toDeitsch) {
  const each = (obj, key, patch) => {
    const target = obj[key];
    if (target == null) return;
    if (typeof patch === 'string') {                // ICONS: plain values
      if (!saved.has(obj)) saved.set(obj, {});
      const s = saved.get(obj);
      if (!(key in s)) s[key] = target;
      obj[key] = toDeitsch ? patch : s[key];
      return;
    }
    if (!saved.has(target)) saved.set(target, Object.fromEntries(Object.keys(patch).map((k) => [k, target[k]])));
    Object.assign(target, toDeitsch ? patch : saved.get(target));
  };
  for (const [obj, patches] of DATA) for (const key in patches) each(obj, key, patches[key]);
  for (const [arr, patches] of LIST) for (const item of arr) if (patches[item.id]) {
    if (!saved.has(item)) saved.set(item, Object.fromEntries(Object.keys(patches[item.id]).map((k) => [k, item[k]])));
    Object.assign(item, toDeitsch ? patches[item.id] : saved.get(item));
  }
}

// ---------- 2 · text on screen ----------
// exact sentences and labels (whitespace inside is collapsed before looking up)
const WORDS = {
  'Uptime City': 'Uptime-Daal',
  'Treasury': 'Geldkischt', 'Residents': 'Leit', 'Happiness': 'Freed', 'Power': 'Graft', 'Compute': 'Kopprechne', 'Jobs': 'Arewet',
  'Population': 'Leit', 'Power balance': 'Graft iwwerich', 'Compute used / available': 'Kopprechne gebraucht / do', 'Jobs filled': 'Arewet besetzt', 'Live weather': 'Wedder graad nau',
  'Game speed': 'Wie schnell', 'Pause (Space)': 'Halt (Leerdaschde)', 'Pause': 'Halt', 'Normal speed (1)': 'Gewehnlich (1)', 'Normal speed': 'Gewehnlich',
  'Fast (2)': 'Schnell (2)', 'Fast': 'Schnell', 'Super fast (3)': 'Arig schnell (3)', 'Super fast': 'Arig schnell',
  'Follow a citizen with the camera (C)': 'Ebber nooch gucke mit der Kamera (C)', 'Follow a citizen': 'Ebber nooch gucke', 'City stats': 'Es Daal in Zahle', 'Following a citizen': 'Mer gucke ebber nooch',
  'Someone else': 'Ebber anners', 'Follow someone else (C)': 'Ebber anners nooch gucke (C)', 'Stop': 'Halt', 'Stop following': 'Nimmi nooch gucke',
  'Following someone out walking': 'Mer gucke ebber nooch wu laaft', 'Following a cyclist': 'Mer gucke em Radfaahrer nooch', 'Following someone on an e-scooter': 'Mer gucke ebber nooch uffm Schtrom-Roller',
  'Following someone on a scooter': 'Mer gucke ebber nooch uffm Roller', 'Following someone on a Vespa': 'Mer gucke ebber nooch uff der Vespa', 'Following a motorcyclist': 'Mer gucke em Motorrad-Faahrer nooch',
  'Mute all sound (M)': 'Alles schtill mache (M)', 'Mute all sound': 'Alles schtill mache',
  'Photo mode: colour grade (P)': 'Bildli-Modus: Farewe (P)', 'Photo mode': 'Bildli-Modus', 'Fit the board to the screen (F)': 'Es ganze Daal zeige (F)',
  'Fit the board to the screen': 'Es ganze Daal zeige', 'Zoom': 'Gucke', 'Zoom in': 'Neecher guck', 'Zoom out': 'Weiter weg guck', 'Zoom in (+, PgUp or Channel +)': 'Neecher guck (+)', 'Zoom out (−, PgDn or Channel −)': 'Weiter weg guck (−)', 'Menu': 'Lischt',
  'Build': 'Baue', '🧹 Demolish': '🧹 Abreisse', 'Demolish (B)': 'Abreisse (B)',
  '💶 Finance': '💶 Geld', 'Finance': 'Geld', 'Craft': 'Mache', 'Market': 'Marrick', 'Integrations': 'Nochberhilf', 'Automate': 'Vun selwer', 'Disasters': 'Unglick',
  'Hide panel': 'Zumache', 'Side panel': 'Seiteblatt',
  '📟 City log': '📜 Daalbuch', 'City log': 'Daalbuch', 'Show the city log': 'Es Daalbuch weise', 'Hide the city log': 'Es Daalbuch zumache',
  "Mayor's office": 'Em Bariyermeeschder sei Schtubb', 'Start a new city': 'Fang en neies Daal aa', 'How to play': 'Wie mer schpielt', 'More apps': 'Meh Apps',
  '💾 Save': '💾 Uffhewe', 'Graphics': 'Bilder', 'Auto (lighter when the game runs slow)': 'Vun selwer (leichder wann es Schpiel langsam lauft)',
  'Full detail': 'Alles ganz genau', 'Light': 'Leicht', 'Lightest (TV, old phones)': 'Gans leicht (Fernseh, alde Telefons)', '🎓 Tutorial': '🎓 Lanning', 'Continue ▶': 'Weiter ▶',
  'City symbols: Wikimedia Commons (public domain). Weather: Open-Meteo.': 'Schtadtwappe: Wikimedia Commons (frei). Wedder: Open-Meteo.',
  'New here? Pick a city and a short tutorial will guide you. The game autosaves every in-game day.': 'Nei do? Nemm en Daal, no weist dir die Lanning wie es geht. Es Schpiel hebt jede Daag selwer uff.',
  'Scheldt, Leien & the port': 'Schelde, Leie un der Haffe', 'The pentagon & the Atomium': 'Es Fimfeck un es Atomium',
  'Leie, Graslei & three towers': 'Leie, Graslei un drei Tarem', 'Dunes, palms & the old souk': 'Dinne, Palme un der alt Souk', 'Fields, barns & buggies': 'Felder, Scheiere un Buggys',
  // status page
  'City status': 'Wie es im Daal geht', 'City status and goals (U)': 'Wie es im Daal geht (U)', 'City goals': 'Was mer noch welle', 'Goals reached': 'Schunn gschafft', 'All goals reached': 'Alles gschafft',
  'Nothing is running yet': 'Es laaft noch nix', 'All systems running': 'Alles laaft gut', '1 building is down': '1 Gebei schteht schtill', '1 building': '1 Gebei',
  'Uptime today': 'Uptime heit', 'Past days': 'Die letschte Daag', 'Days in a row at 99%': 'Daag noochenanner 99%', 'Average repair time': 'So lang dauert flicke',
  'Right now': 'Graad nau', 'No power': 'Ken Graft', 'No Wi-Fi': 'Ken Laddernschein', 'Waiting for power': 'Waart uff Graft', 'Waiting for Wi-Fi': 'Waart uff Laddernschein', 'Show': 'Weis mer', 'Power cut': 'Ken Graft', 'Services': 'Was laaft',
  '30 days ago': 'Vor 30 Daag', '99% or more': '99% odder meh', '95% or more': '95% odder meh', 'below 95%': 'unner 95%', 'Today': 'Heit',
  'Every hour counts for each building you built. End a day at 95% or more and the residents pay a bonus; at 99% or more your streak grows.': 'Jede Schtund zehlt fer jedes Gebei wu du gebaut hoscht. Mit 95% odder meh am End vum Daag bezaahle die Leit ebbes extra; mit 99% odder meh wachst dei Reih.',
  'Incident history': 'Was schunn all kaputt waar', 'No incidents so far.': 'Noch ken Druwwel ghatt.', 'still open': 'noch net gflickt', 'building removed': 'Gebei is weck', 'fixed at once': 'glei gflickt',
  'Uptime bonus': 'Extra fer gudi Uptime', 'Goals': 'Gschafft',
  // inspector
  'Close': 'Zumache', 'Needs Wi-Fi': 'Brauch Laddernschein', 'yes': 'ya', 'Max income/h': 'Meescht Geld/Schtund', 'Built / allowed': 'Gebaut / erlaabt',
  'Wi-Fi radius': 'Laddernschein-Weit', 'Base revenue/h': 'Geld/Schtund', 'Upkeep/h': 'Unnerhalt/Schtund', 'Efficiency': 'Wie gut es schafft', 'Price': 'Preis',
  'Landmark': 'Wohrzeeche', 'Title deed': 'Grundbrief', 'For sale': 'Zu verkaafe',
  "🏅 Protected landmark: it can't be demolished, and it makes the whole city happier.": '🏅 Wohrzeeche: des reisst mer net ab, un es macht es ganz Daal froh.',
  '🏚️ Damaged by a disaster. It gives no happiness until it is repaired.': '🏚️ Kaputt vun eme Unglick. Es macht ken Freed bis es gflickt is.',
  '🏚️ Damaged by a disaster. It does nothing until it is repaired.': '🏚️ Kaputt vun eme Unglick. Es schafft nix bis es gflickt is.',
  '🔌 No power: this building is switched off. Build more Solar Roofs or Wind Turbines.': '🔌 Ken Graft: des schafft graad net. Bau meh Sunnedecher odder Windreder.',
  "📵 No internet: it can't work without Wi-Fi. Build a 5G Lamppost nearby.": '📵 Ken Laddernschein: so kann es net schaffe. Bau en Laddernposchde in die Neh.',
  '📵 No Wi-Fi signal. Build a 5G Lamppost nearby.': '📵 Ken Laddernschein. Bau en Laddernposchde in die Neh.',
  'Click a green lot to build. Press Esc to cancel.': 'Klick uff en griener Blatz fer zu baue. Esc hert uff.',
  // finance
  'last 5 days': 'letscht 5 Daag', 'Tax rate': 'Schteier', 'Today so far': 'Heit bis nau', 'Yesterday': 'Geschder', 'Loans': 'Gelehnt Geld', 'Outstanding': 'Noch schuldich',
  'No data yet': 'Noch nix do', 'Net': 'Iwwerich',
  'Resident taxes': 'Schteier vun de Leit', 'Shop & office revenue': 'Geld vun de Schtende', 'Building upkeep': 'Unnerhalt', 'Loan interest': 'Zins',
  'Market sales': 'Marrick verkaaft', 'Market purchases': 'Marrick kaaft', 'Repairs': 'Flicke', 'Street cleaning': 'Schtrosse butze',
  'Incident fixes': 'Druwwel flicke', 'Treasury interest': 'Zins uff die Geldkischt',
  // craft
  'Inventory': 'Was mer hen', 'Workshop queue': 'Schreinerschap-Reih', 'Recipes': 'Rezepte',
  'workshops need power and Wi-Fi': 'Schreinerschaps brauche Graft un Laddernschein', 'build a Maker Workshop first': 'bau zerscht en Schreinerschap',
  'Queue is empty. Pick a recipe below.': 'Die Reih is leer. Nemm en Rezept do unne.',
  // market
  "Prices move every hour. Sell when they're high, or let an automation rule do it for you.": 'Die Preise geh jede Schtund uff un ab. Verkaaf wann sie hoch sin, odder loss en Regel des duh.',
  'Sell': 'Verkaafe', 'Buy 5': '5 kaafe', 'Nothing to sell': 'Nix zum verkaafe', 'Not enough money': 'Net genunk Geld',
  // integrations
  'Free compute': 'Frei Kopprechne', 'Deploy': 'Aaschtelle', 'Disconnect': 'Abhenge', '✅ live': '✅ laaft', '🔗 Integration deployed!': '🔗 Nochberhilf aagschtellt!',
  "Integrations connect your city's IT systems. Each one costs compute (build a Harbour Data Hub for more) plus some crafted parts.": 'Nochberhilf verbinnt die Heef im Daal. Jedes koscht Kopprechne (bau en Grossi Hoischeier fer meh) un en paar gmachte Sache.',
  // disasters
  'Buy a disaster, then click the map to drop it there. Buildings you built can be wiped out. Landmarks and the old city get': 'Kaaf en Unglick, no klick uffs Daal wu es hie soll. Was du gebaut hoscht, kann weck sei. Wohrzeeche un die alte Heef werre',
  'damaged': 'verschadt', '🏚️ and stop working until repaired. Streets fill with': '🏚️ un schaffe nimmi bis sie gflickt sin. Die Schtrosse fille sich mit',
  'rubble': 'Schutt', 'Clean-up': 'Uffraume', 'Damaged buildings': 'Verschadte Gebeier', 'Streets with rubble': 'Schtrosse mit Schutt',
  '🔧 Repair all': '🔧 Alles flicke', '🧹 Clean all streets': '🧹 All Schtrosse butze',
  'Nothing repaired (no damage, or not enough money)': 'Nix gflickt (nix kaputt, odder net genunk Geld)', 'No rubble to clean, or not enough money': 'Ken Schutt, odder net genunk Geld',
  // automate
  'Quick templates': 'Schnelle Muschder', 'Sell chips > €55': 'Mehl verkaafe > €55', 'Craft a chip daily': 'Jede Daag Mehl mache', 'Auto-patch': 'Vun selwer flicke',
  'Tax up when broke': 'Schteier nuff wann es Geld all is', 'New rule': 'Neie Regel', 'WHEN': 'WANN', 'THEN': 'NO', '➕ Add rule': '➕ Regel dezu',
  'Active rules': 'Regle wu laafe', 'No rules yet. Try a template!': 'Noch ken Regle. Browier en Muschder!', '⚙️ Rule added': '⚙️ Regel dezu',
  'On': 'Aa', 'Off': 'Aus', 'Delete this rule': 'Die Regel weckduh', 'When (trigger)': 'Wann', 'Trigger resource': 'Was', 'Trigger amount': 'Wieviel',
  'Then (action)': 'No', 'Action resource': 'Was', 'Recipe to craft': 'Rezept', 'Tax rate slider': 'Schteier',
  // weather
  'Loading…': 'Laade…', 'Weather offline': 'Ken Wedder', 'Could not reach the weather service.': 'Es Wedder-Amt waar net zu reeche.',
  // tutorial
  '⏳ waiting for you…': '⏳ waart uff dich…', 'Skip tutorial': 'Lanning iwwerhubbe',
  // toasts, errors and the log
  '🚨 Incident! Look for the red ! on the map': '🚨 Druwwel! Guck fer es rot ! uffm Daal', '💾 Saved!': '💾 Uffghowe!', 'Could not save in this browser': 'Konnt net uffhewe in dem Browser',
  'Parks are protected. Build on an empty lot': 'Die Felder bleiwe. Bau uff en leere Blatz', 'Build on an empty lot, not on streets or water': 'Bau uff en leere Blatz, net uff die Schtrooss odder ins Wasser',
  'There is already a building here': 'Do schteht schunn ebbes', 'Not unlocked yet': 'Noch net frei', 'Nothing to demolish': 'Do is nix zum abreisse',
  'Unknown disaster': 'Des Unglick kenne mer net', 'A flood has to start at the waterfront': 'Hochwasser fangt am Wasser aa', 'Nothing to repair here': 'Do is nix zum flicke',
  'No rubble here': 'Do is ken Schutt', 'Build a Maker Workshop first': 'Bau zerscht en Schreinerschap', 'The queue is full (8)': 'Die Reih is voll (8)',
  'Not enough ingredients': 'Net genunk Sach', 'Already deployed': 'Is schunn aagschtellt', 'Not enough free compute': 'Net genunk frei Kopprechne',
  'No incident here': 'Do is ken Druwwel', 'Nothing to repay': 'Nix zum zerickbezaahle', 'Save loaded. Welcome back, Mayor.': 'Alles gelaade. Willkumm zerick, Bariyermeeschder.',
  '⚠️ The city is deep in debt! Take a loan or cut costs.': '⚠️ Es Daal hot arig Schulde! Lehn Geld odder schpaar ebbes.',
  'Luckily nothing was hit.': 'Glick ghatt, nix is gedroffe.',
};
const WEATHER = { Clear: 'Hell', Cloudy: 'Wolkich', Fog: 'Newwel', Drizzle: 'Nieselreggel', Rain: 'Reggel', Snow: 'Schnee', Thunderstorm: 'Dunnerwedder' };
// sentences with numbers and names in them; $n are the captured parts (already Deitsch where they are names)
const RULES = [
  [/^Day (\d+) · (\d\d:\d\d)$/, 'Daag $1 · $2'],
  [/^🔒 (\d+) residents$/, '🔒 $1 Leit'],
  [/^(\d+) down$/, '$1 schtill'],
  [/^(\d+) buildings are down$/, '$1 Gebeier schtehn schtill'],
  [/^(\d+) buildings$/, '$1 Gebeier'],
  [/^(\d+) more$/, 'noch $1'],
  [/^lasted (\d+) h$/, '$1 Schtund lang'],
  [/^fixed in (\d+) h$/, 'gflickt in $1 Schtund'],
  [/^Day (\d+): no data$/, 'Daag $1: nix'],
  [/^Day (\d+): (.+)$/, 'Daag $1: $2'],
  [/^🎯 Goal reached: (.+)\. Reward: (.+)\.$/, '🎯 Gschafft: $1. Defier: $2.'],
  [/^🎯 Your city had already reached (\d+) goals: (.+)\.$/, '🎯 Es Daal hot schunn $1 Sache gschafft: $2.'],
  [/^built \/ allowed on this map$/, 'gebaut / erlaabt im Daal'],
  [/^([\s\S]*) \(this map has room for (\d+)\)$/, '$1 (Blatz fer $2 im Daal)'],
  [/^Reach (\d+) residents to unlock (.+)$/, 'Mach $1 Leit voll, no kannscht $2 baue'],
  [/^🎉 New building: (.+)$/, '🎉 Ebbes Neies: $1'],
  [/^🔧 Crafted (\d+)× (.+)\.$/, '🔧 $1× $2 gemacht.'],
  [/^🔧 Crafted (.+)$/, '🔧 $1 gemacht'],
  [/^🔧 Repair for (.+)$/, '🔧 Flicke fer $1'],
  [/^🛠️ Patch for (.+)$/, '🛠️ Flicke fer $1'],
  [/^🧹 Demolish \(\+(.+)\)$/, '🧹 Abreisse (+$1)'],
  [/^(.+)! This building is offline\.$/, '$1! Des schafft graad nimmi.'],
  [/^Need (€[\d,]+) for a (.+)$/, 'Brauch $1 fer en $2'],
  [/^Need (€?[\d,]+)$/, 'Brauch $1'],
  [/^Need (\d+)× (.+)$/, 'Brauch $1× $2'],
  [/^Needs (\d+) free compute$/, 'Brauch $1 frei Kopprechne'],
  [/^This city has room for only (\d+)× (.+)$/, 'Im Daal is nur Blatz fer $1× $2'],
  [/^(.+) is a protected landmark$/, '$1 is en Wohrzeeche'],
  [/^Welcome to (.+), Mayor! You start with (.+)\.$/, 'Willkumm in $1, Bariyermeeschder! Du fangscht aa mit $2.'],
  [/^🎉 Unlocked: (.+)$/, '🎉 Nau frei: $1'],
  [/^Built (.+) for (.+)\.$/, '$1 gebaut fer $2.'],
  [/^Demolished (.+)\. Refund: (.+)\.$/, '$1 abgerisse. Zerick: $2.'],
  [/^🔧 Repaired (\d+) buildings?$/, '🔧 $1 Gebei gflickt'],
  [/^🔧 Repaired (.+) \((.+)\)\.$/, '🔧 $1 gflickt ($2).'],
  [/^🧹 Cleanup crew cleared (\d+) streets? \((.+)\)\.$/, '🧹 Die Nochbere hen $1 Schtrosse gebutzt ($2).'],
  [/^🔗 Integration live: ([^.]+)\. (.+)$/, '🔗 Nochberhilf laaft: $1. $2'],
  [/^Integration disconnected: (.+)$/, 'Nochberhilf abghengt: $1'],
  [/^(🛠️ Patched|🤖 Auto-fixed) (.+) at (.+) \((.+)\)\.$/, (m, a, b, c, d) => `${a.startsWith('🤖') ? '🤖 Vun selwer gflickt' : '🛠️ Gflickt'}: ${b} bei ${c} (${d}).`],
  [/^(\S+) (.+) at (.+)! Click it to patch \((.+)\)\.$/, '$1 $2 bei $3! Klick druff fer flicke ($4).'],
  [/^📒 Day (\d+) closed: (.+)\.$/, '📒 Daag $1 is rum: $2.'],
  [/^🏦 Borrowed (.+)\. Interest: 2% a day\.$/, '🏦 $1 gelehnt. Zins: 2% am Daag.'],
  [/^🏦 Repaid (.+) of your loan\.$/, '🏦 $1 zerickbezaahlt.'],
  [/^🏦 Borrow (.+)$/, '🏦 $1 lehne'],
  [/^Repay (.+)$/, '$1 zerickbezaahle'],
  [/^Sold for (.+)$/, 'Verkaaft fer $1'],
  [/^Sell all (.+)$/, 'All $1 verkaafe'],
  [/^Buy 5 (.+)$/, '5 $1 kaafe'],
  [/^Buy (€[\d,]+)$/, 'Kaafe $1'],
  [/^speed ×(.+)$/, 'Schnell ×$1'],
  [/^(\S+) Click the map to unleash the (.+)\. Esc cancels\.$/, '$1 Klick uffs Daal, no kummt es $2. Esc hert uff.'],
  [/^: click a rubble tile to clear it \((.+)\)\.$/, ': klick uff en Schutt-Blatz fer ihn weck zu mache ($1).'],
  [/^IF this, THEN that\. Rules check every hour and use (\d+) compute each while they're on\.$/, 'WANN des, NO sell. Regle gucke jede Schtund un brauche $1 Kopprechne jede, wann sie aa sin.'],
  [/^Tax runs from (\d+)% to (\d+)%\. .* (\d+)% is the sweet spot\.$/, 'Die Schteier geht vun $1% bis $2%. Es meescht geht an die Regierung, im Daal bleibt nur en glee Schtick. Hoche Schteier mache die Leit brummlich; $3% is graad recht.'],
  [/^⚙️ Rule #(\d+): (.+)$/, (m, n, r) => `⚙️ Regel #${n}: ${ruleResult(r)}`],
  [/^Live · (.+)$/, 'Graad nau · $1'],
  [/^Fetching the real weather in (.+)…$/, 'Es echt Wedder in $1 waard gholt…'],
  [/^Real weather in (.+) right now \(wind (\d+) km\/h\), refreshed every 10 minutes\.$/, 'Es echt Wedder in $1 graad nau (Wind $2 km/h), alle zehe Minudde nei.'],
  [/^(Clear|Cloudy|Fog|Drizzle|Rain|Snow|Thunderstorm)( · .+)?$/, (m, w, rest) => WEATHER[w] + (rest || '')],
  [/^Tutorial · (\d+\/\d+)$/, 'Lanning · $1'],
  [/^Start a new city in (.+)\? Your current city will be lost\.$/, 'En neies Daal in $1 aafange? Dei jetzich Daal is no weck.'],
];
// pieces inside longer sentences (the disaster summary in the log)
const PIECES = [
  [/(\d+) destroyed/g, '$1 kaputt'], [/(\d+) damaged/g, '$1 verschadt'], [/(\d+) streets blocked/g, '$1 Schtrosse zu'],
  [/Luckily nothing was hit\./g, 'Glick ghatt, nix is gedroffe.'], [/ (\d+) residents were beamed up\./g, ' $1 Leit sin nuff in der Himmel gezoge warre.'],
];
function ruleResult(r) {
  const R = [[/^sold half the (.+) for (.+)$/, 'halwer $1 verkaaft fer $2'], [/^sold (.+) for (.+)$/, '$1 verkaaft fer $2'], [/^bought 5 (.+)$/, '5 $1 kaaft'],
    [/^queued (.+)$/, '$1 in die Reih'], [/^tax → (.+)$/, 'Schteier → $1'], [/^patched (\d+) incident\(s\)$/, '$1 Druwwel gflickt']];
  for (const [re, to] of R) if (re.test(r)) return r.replace(re, to);
  return r;
}
export function tr(text) {
  if (!on || !text) return text;
  const lead = text.match(/^\s*/)[0], trail = text.match(/\s*$/)[0], core = text.trim().replace(/\s+/g, ' ');
  if (!core) return text;
  if (WORDS[core]) return lead + WORDS[core] + trail;
  for (const [re, to] of RULES) if (to && re.test(core)) return lead + core.replace(re, to) + trail;
  let out = core;
  for (const [re, to] of PIECES) out = out.replace(re, to);
  return out === core ? text : lead + out + trail;
}

// the live translator: text nodes and the labels people and screen readers see
const ATTRS = ['title', 'aria-label', 'placeholder'];
const origText = new Map(), origAttr = new Map();
let busy = false;
function translateNode(n) {
  if (n.nodeType === 3) {
    const p = n.parentNode;
    if (!p || p.closest?.('script, style, #s-city')) return;
    const v = n.nodeValue, t = tr(v);
    if (t !== v) { if (!origText.has(n)) origText.set(n, v); n.nodeValue = t; }
    return;
  }
  if (n.nodeType !== 1 || n.matches('script, style, canvas')) return;
  for (const a of ATTRS) {
    const v = n.getAttribute(a);
    if (v) { const t = tr(v); if (t !== v) { const m = origAttr.get(n) || {}; if (!(a in m)) m[a] = v; origAttr.set(n, m); n.setAttribute(a, t); } }
  }
  for (const c of n.childNodes) translateNode(c);
}
const observer = new MutationObserver((muts) => {
  if (busy || !on) return;
  busy = true;
  try {
    for (const m of muts) {
      if (m.type === 'childList') m.addedNodes.forEach(translateNode);
      else if (m.type === 'characterData') translateNode(m.target);
      else if (m.type === 'attributes') translateNode(m.target);
    }
  } finally { busy = false; }
});

// longer blocks with markup: the menu text and the tutorial
const MENU_P = 'Baue Bauereheiser, Graft un Laddernposchde, mach Sache in der Schreinerschap, un loss Regle es Daal fer dich schaffe.';
const MENU_HOWTO = `
        <li><b>Klick</b> uff en Gebei in der Lischt, no uff en griener Blatz.</li>
        <li><b>Zieh</b> fer rumgucke, <b>scroll</b> odder petz mit zwee Finger fer nooch, <b>Esc</b> hert uff.</li>
        <li><b>Klick</b> uff ebber uff der Schtrooss (odder <b>C</b>) un guck ne nooch.</li>
        <li>Es Wedder uffm Daal is es <b>echt Wedder</b> in Lancaster County graad nau.</li>
        <li>Was Graft braucht 🔌 schafft nimmi wann die Graft net langt. Schtende, Scheiere un Silos schaffe net ohne Laddernschein 📵, die Mills nur halwer.</li>
        <li>En rot <b>!</b> is Druwwel. Klick druff fer es flicke.</li>
        <li>Owwe schteht dei <b>Uptime</b> un was als neegscht kummt. Klick druff (odder <b>U</b>) fer alles sehne.</li>`;
export const TUTORIAL = [
  { title: 'Willkumm, Bariyermeeschder! 👋', text: 'Do im Daal helft jeder jedem: die Heef bezaahle Schteier, die Mills mache Mehl, un die Nochberhilf schafft vun selwer. Kumm, mir baue zamme.', manual: 'Allrecht' },
  { title: '1 · Zerscht en Ladder 🏮', text: 'Was ken Laddernschein hot, schafft nur halwer. Nemm der <b>Laddernposchde</b> in der Lischt, no klick uff en griener Blatz.', hl: '[data-b="lamp"]' },
  { title: '2 · Heiser 🏡', text: 'Bau <b>2 Bauereheiser</b> im Laddernschein-Ring. Die Leit bezaahle jede Schtund Schteier.', hl: '[data-b="gable"]' },
  { title: '3 · Graft ⚡', text: 'Alles braucht Graft. Guck uff die ⚡ Zaahl owwe. Bau en <b>Sunnedach</b>, no bleibt sie plus.', hl: '[data-b="solar"]' },
  { title: '4 · Vun de Felder ⛏️', text: 'Bau en <b>Dreschscheier</b> un en <b>Saagmill</b>. Die fille jede Schtund dei Vorrat.', hl: '[data-b="quarry"]' },
  { title: '5 · Geld 💶', text: 'Unner <b>Geld</b> sicht mer was reikummt un was nausgeht. Mit ⏩ owwe geht die Zeit schneller. Mach <b>60 Leit</b> voll, no kannscht meh baue.', hl: '[data-tab="finance"]' },
  { title: '6 · Schreinerschap 🪚', text: 'Bau en <b>Schreinerschap</b>. Do werd aus Weeze un Holz ebbes Neies.', hl: '[data-b="fab"]' },
  { title: '7 · Mache 🔧', text: 'Geh uff <b>Mache</b> un mach <b>Mehl</b> (2 Weeze + 1 Holz). Mit gmachte Sache kannscht grossi Heef baue, odder du verkaafscht sie.', hl: '[data-tab="craft"]' },
  { title: '8 · Vun selwer ⚙️', text: 'Geh uff <b>Vun selwer</b> un mach en Regel, zum Beispiel "Vun selwer flicke". Regle schaffe jede Schtund ganz allee.', hl: '[data-tab="automate"]' },
  { title: '9 · Nochberhilf 🔗', text: 'Mit <b>Nochberhilf</b> verbinnscht du die Heef (Gaulschtall, Geldkischt, Schreinerei…) fer immer. Des braucht Kopprechne: bau schpeeder en <b>Grossi Hoischeier</b> fer meh.', hl: '[data-tab="integrations"]', manual: 'Ich hab\'s' },
  { title: 'Guck fer Druwwel 🚨', text: 'En rot <b>!</b> iwwer eme Gebei is Druwwel: Wesbe, en Fux im Hinkelschtall… Klick druff fer es flicke, odder loss en Regel des duh. Dei <b>Uptime</b> un was als neegscht kummt schteht owwe (<b>U</b>). Viel Freed im Daal!', manual: 'Fattich' },
];

const PAGE_TITLE = document.title;
const BRAND_LOGO = { en: '🏙️', pdc: '🐴' };
let menuSaved = null;
export function applyTheme(mapId) {
  document.body.classList.toggle('desert', !!MAPS[mapId]?.desert);
  const want = MAPS[mapId]?.lang === 'pdc';
  if (want === on) return;
  on = want;
  swapData(on);
  document.body.classList.toggle('amish', on);
  document.documentElement.lang = on ? 'pdc' : 'en';
  document.title = on ? 'Uptime-Daal' : PAGE_TITLE;
  const logo = document.querySelector('.brand .logo'); if (logo) logo.textContent = on ? BRAND_LOGO.pdc : BRAND_LOGO.en;
  const p = document.querySelector('#menu .card > p'), how = document.querySelector('#menu .howto');
  if (on) {
    if (!menuSaved && p && how) menuSaved = { p: p.innerHTML, how: how.innerHTML };
    if (p) p.textContent = MENU_P;
    if (how) how.innerHTML = MENU_HOWTO;
    busy = true;
    try { translateNode(document.body); } finally { busy = false; }
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  } else {
    observer.disconnect();
    // put the English back on everything that was translated and is still on screen
    for (const [n, v] of origText) if (n.isConnected) n.nodeValue = v;
    for (const [n, m] of origAttr) if (n.isConnected) for (const a in m) n.setAttribute(a, m[a]);
    origText.clear(); origAttr.clear();
    if (menuSaved) { if (p) p.innerHTML = menuSaved.p; if (how) how.innerHTML = menuSaved.how; }
  }
}
