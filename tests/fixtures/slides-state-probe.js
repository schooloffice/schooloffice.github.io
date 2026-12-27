// Лише для тестів: відкриває модель редактора зі сторінки в iframe (CSP не дозволяє inline-скрипти й eval).
import { serializePresentation, state } from '../../slides/js/state.js';

window.slidesStateProbe = { serializePresentation, state };
