// Lastseen, the page. One house on stage, a panel of words beside it, and eight screens.
import '../styles/base.css';
import '../styles/screens.css';
import '../styles/print.css';
import { tr } from './i18n';
import { circleScreen } from './screens/circle';
import { findScreen } from './screens/find';
import { homeScreen } from './screens/home';
import { houseScreen } from './screens/house';
import { privacyScreen } from './screens/privacy';
import { seenScreen } from './screens/seen';
import { talkScreen } from './screens/talk';
import { trailScreen } from './screens/trail';
import { takeJoinFromAddress } from './share';
import { route, start } from './shell';
import { findOwn, openOwn } from './state';

// The typeface is a package of its own; the page still reads well in the system face when it is not installed.
const fonts = import.meta.glob('/node_modules/@fontsource-variable/bricolage-grotesque/index.css');
for (const load of Object.values(fonts)) void load();

route('', () => tr('Ask', 'Preguntar'), homeScreen, true);
route('seen', () => tr('Seen it', 'Lo vi'), seenScreen, true);
route('find', () => tr('Find', 'Encontrar'), findScreen, true);
route('trail', () => tr('Trail', 'Rastro'), trailScreen, true);
route('talk', () => tr('Assistant', 'Asistente'), talkScreen, true);
route('house', () => tr('My house', 'Mi casa'), houseScreen);
route('circle', () => tr('Circle', 'Círculo'), circleScreen);
route('privacy', () => tr('Privacy', 'Privacidad'), privacyScreen);

// An invitation link carries its secret after the '#'. It is taken out of the address before anything is drawn.
takeJoinFromAddress();
const root = document.getElementById('app');
if (root) {
  // The demo house is on screen at once. A house kept on this device takes its place as soon as it is read.
  const ctx = start(root);
  void findOwn().then(found => { if (found && openOwn()) ctx.refresh(); });
}
