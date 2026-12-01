const STORAGE_KEY = 'mill_view_auth_v1';
const EXPECTED_HASH = '3962194e97617b2e'; // hashPass('nailsworth')

function hashPass(str: string): string {
  const s = 'mv-gl5:' + str.trim().toLowerCase();
  let h1 = 0x811c9dc5 >>> 0;
  let h2 = 0x01000193 >>> 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (c + i * 31) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/**
 * Gates access behind a case-insensitive password prompt ('Nailsworth'),
 * remembered in localStorage on the user's browser and skipped on Cast TV screens.
 */
export function ensurePasswordUnlocked(root: HTMLElement, skipForCast: boolean): Promise<void> {
  if (skipForCast) return Promise.resolve();

  try {
    if (window.localStorage.getItem(STORAGE_KEY) === EXPECTED_HASH) {
      return Promise.resolve();
    }
  } catch {
    // Storage access blocked; continue to prompt
  }

  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'auth-overlay';
    overlay.innerHTML = `
      <div class="auth-card glass">
        <h1>Mill View</h1>
        <div class="auth-sub">Dunkirk Mills · Nailsworth Valley</div>
        <form class="auth-form" id="auth-form">
          <input
            type="password"
            class="auth-input"
            id="auth-input"
            placeholder="Enter password"
            autocomplete="current-password"
            required
          />
          <button type="submit" class="auth-btn">Enter</button>
        </form>
        <div class="auth-error" id="auth-error"></div>
      </div>
    `;
    root.appendChild(overlay);

    const form = overlay.querySelector('#auth-form') as HTMLFormElement;
    const input = overlay.querySelector('#auth-input') as HTMLInputElement;
    const errorEl = overlay.querySelector('#auth-error') as HTMLElement;

    requestAnimationFrame(() => input.focus());

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (hashPass(input.value) === EXPECTED_HASH) {
        try {
          window.localStorage.setItem(STORAGE_KEY, EXPECTED_HASH);
        } catch {
          // Ignore storage error
        }
        overlay.remove();
        resolve();
      } else {
        errorEl.textContent = 'Incorrect password — please try again';
        input.focus();
        input.select();
      }
    });
  });
}
