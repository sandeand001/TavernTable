import RadialMenu from '../../../src/ui/components/RadialMenu.js';
import { RADIAL_EMOTES } from '../../../src/config/HumanoidActionCatalog.js';
import { MOVEMENT_CONDITIONS } from '../../../src/config/TokenMovementConfig.js';

describe('Available token radial actions', () => {
  let menu;
  let action;

  beforeEach(() => {
    menu = new RadialMenu().attach();
    action = jest.fn();
    menu.onAction(action);
    menu.show({ token: { id: 'token-1', name: 'Mannequin 1' }, screenX: 400, screenY: 300 });
  });

  afterEach(() => {
    menu.hide();
    menu.root.remove();
  });

  test('an unavailable status cannot be applied by pointer or keyboard', () => {
    menu.setActionAvailability({
      'status-prone': { allowed: false, pressed: true, reason: 'Not enough movement to stand.' },
    });
    menu.root
      .querySelector('path[data-action-id="statuses"]')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const prone = menu.root.querySelector('path[data-sub-action-id="status-prone"]');
    expect(prone.getAttribute('aria-disabled')).toBe('true');
    expect(prone.textContent).toContain('Not enough movement to stand.');
    prone.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    prone.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(action).not.toHaveBeenCalled();
    expect(menu.root.classList.contains('hidden')).toBe(false);
  });

  test('keeps naming on the sheet, not in the radial menu', () => {
    const buttons = [...menu.root.querySelectorAll('path[data-action-id]')];
    expect(buttons.map((button) => button.getAttribute('aria-label')).sort()).toEqual([
      'Character Sheet',
      'Emotes',
      'Statuses',
    ]);
    expect(menu.root.querySelector('[data-action-id="rename"]')).toBeNull();
    expect(menu.root.textContent).toContain('Mannequin 1');
  });

  test('a grounded flyer gets Take flight, while airborne controls replace it with Raise, Lower and Drop', () => {
    menu.setActionAvailability({ 'take-flight': { visible: true, allowed: true } });
    expect(menu.root.querySelector('path[data-action-id="take-flight"]')).not.toBeNull();
    expect(menu.root.querySelector('path[data-action-id="flight-raise"]')).toBeNull();
    menu.setActionAvailability({
      'flight-raise': { visible: true, allowed: true },
      'flight-lower': { visible: true, allowed: true },
      'flight-drop': { visible: true, allowed: true },
    });
    expect(menu.root.querySelector('path[data-action-id="take-flight"]')).toBeNull();
    expect(
      [...menu.root.querySelectorAll('path[data-action-id]')]
        .map((entry) => entry.getAttribute('aria-label'))
        .sort()
    ).toEqual(['Character Sheet', 'Drop', 'Emotes', 'Lower', 'Raise', 'Statuses']);
  });

  test('a flyer with hidden support reports that ground height is unavailable', () => {
    menu.show({
      token: { id: 'token-1', name: 'Mannequin 1' },
      screenX: 400,
      screenY: 300,
      getFlightStatus: () => ({ flying: true, heightFeet: null, speed: 60, remaining: 55 }),
    });
    expect(menu.root.textContent).toContain('Ground height unavailable');
    expect(menu.root.textContent).toContain('Fly 60 ft | 55 ft remaining');
  });

  test.each(['raise', 'lower'])(
    '%s exposes exactly 5, 10, 15 and 20 feet with unaffordable choices disabled',
    (kind) => {
      menu.setActionAvailability({
        [`flight-${kind}`]: { visible: true, allowed: true },
        [`flight-${kind}-15`]: { allowed: false, reason: 'Only 10 feet remain.' },
        [`flight-${kind}-20`]: { allowed: false, reason: 'Only 10 feet remain.' },
      });
      menu.root
        .querySelector(`path[data-action-id="flight-${kind}"]`)
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(
        [...menu.root.querySelectorAll('path[data-sub-action-id]')].map((entry) =>
          entry.getAttribute('aria-label')
        )
      ).toEqual([5, 10, 15, 20].map((feet) => `${kind === 'raise' ? '+' : '-'}${feet} ft`));
      const disabled = menu.root.querySelector(`path[data-sub-action-id="flight-${kind}-20"]`);
      expect(disabled.getAttribute('aria-disabled')).toBe('true');
      disabled.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(action).not.toHaveBeenCalled();
      menu.root
        .querySelector(`path[data-sub-action-id="flight-${kind}-10"]`)
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(action).toHaveBeenCalledWith(
        expect.objectContaining({ actionId: `flight-${kind}-10` })
      );
    }
  );

  test('unavailable Take flight cannot hide the menu or activate by pointer or keyboard', () => {
    menu.setActionAvailability({
      'take-flight': { visible: true, allowed: false, reason: 'Not enough movement.' },
    });
    const takeoff = menu.root.querySelector('path[data-action-id="take-flight"]');
    expect(takeoff.getAttribute('aria-disabled')).toBe('true');
    takeoff.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    takeoff.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(action).not.toHaveBeenCalled();
    expect(menu.root.classList.contains('hidden')).toBe(false);
  });

  test.each(['raise', 'lower'])(
    '%s shows signed elevation amounts directly without hovering',
    (kind) => {
      menu.setActionAvailability({ [`flight-${kind}`]: { visible: true, allowed: true } });
      menu.root
        .querySelector(`path[data-action-id="flight-${kind}"]`)
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const sign = kind === 'raise' ? '+' : '-';
      const options = [...menu.root.querySelectorAll('.radial-submenu-icon')];
      expect(options.map((option) => option.textContent)).toEqual(
        [5, 10, 15, 20].map((feet) => `${sign}${feet} ft`)
      );
      expect(options.every((option) => option.dataset.hover !== 'true')).toBe(true);
    }
  );

  test('the outer status ring shows independent committed conditions and stays open for edits', () => {
    const status = (name) => menu.root.querySelector(`path[data-sub-action-id="status-${name}"]`);
    const available = { 'status-prone': { pressed: true, allowed: true } };
    menu.setActionAvailability(available);
    menu.root
      .querySelector('path[data-action-id="statuses"]')
      .dispatchEvent(new MouseEvent('click'));
    expect(
      [...menu.root.querySelectorAll('path[aria-pressed]')].map((node) => node.dataset.subActionId)
    ).toEqual(MOVEMENT_CONDITIONS.map((condition) => `status-${condition}`));
    expect(
      menu.root.querySelector('.radial-status-name[data-sub-action-id="status-prone"]').textContent
    ).toContain('\u2713');
    status('stunned').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(action).toHaveBeenLastCalledWith(
      expect.objectContaining({ actionId: 'status-stunned', active: true })
    );
    expect(status('stunned').getAttribute('aria-pressed')).toBe('false');
    menu.setActionAvailability(
      { ...available, 'status-stunned': { allowed: true, pressed: true } },
      { preserveSubmenu: true }
    );
    expect(status('stunned').getAttribute('aria-pressed')).toBe('true');
    expect(status('prone').getAttribute('aria-pressed')).toBe('true');
    status('prone').dispatchEvent(new MouseEvent('click'));
    expect(action).toHaveBeenLastCalledWith(
      expect.objectContaining({ actionId: 'status-prone', active: false })
    );
    expect(menu.root.classList.contains('hidden')).toBe(false);
  });

  test('emote pages expose every named emote without consuming a command or crowding the wheel', () => {
    menu.root.querySelector('path[data-action-id="emotes"]').dispatchEvent(new MouseEvent('click'));
    const ids = [];
    for (let page = 0; page < 4; page++) {
      const buttons = [...menu.root.querySelectorAll('path[data-sub-action-id]')];
      expect(buttons.length).toBeLessThanOrEqual(10);
      ids.push(
        ...buttons
          .map((entry) => entry.dataset.subActionId)
          .filter((id) => !id.startsWith('emotes-'))
      );
      buttons
        .find((entry) => entry.dataset.subActionId === 'emotes-next')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    }
    expect(ids).toEqual(RADIAL_EMOTES.map((emote) => emote.id));
    expect(ids).toContain('action-wave');
    expect(ids).not.toContain('emote-idle');
    expect(action).not.toHaveBeenCalled();
    expect(menu.root.querySelector('path[data-sub-action-id="emote-rumba"]')).not.toBeNull();
  });

  test('an asynchronous result for a previous token cannot mark the current menu active', () => {
    const previous = { id: 'previous' };
    const current = { id: 'current' };
    menu.show({ token: previous });
    menu.setActiveCommand('emotes', previous);
    expect(menu.root.querySelector('path[data-action-id="emotes"]').dataset.active).toBe('true');
    menu.show({ token: current });
    menu.setActiveCommand('emotes', previous);
    expect(menu.root.querySelector('path[data-action-id="emotes"]').dataset.active).toBeUndefined();
  });

  test('opens the character sheet action directly for its own token', () => {
    menu.root
      .querySelector('path[data-action-id="character-sheet"]')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(action).toHaveBeenCalledWith(
      expect.objectContaining({ actionId: 'character-sheet', tokenId: 'token-1' })
    );
    expect(menu.root.classList.contains('hidden')).toBe(true);
  });

  test('keyboard activation selects a specific emote from the first page', () => {
    menu.root
      .querySelector('path[data-action-id="emotes"]')
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
    const emote = menu.root.querySelector('path[data-sub-action-id="emote-rumba"]');
    expect(emote).not.toBeNull();
    emote.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(action).toHaveBeenCalledWith(expect.objectContaining({ actionId: 'emote-rumba' }));
  });

  test('a closed menu is inert so its transparent SVG cannot intercept map controls', () => {
    expect(menu.root.inert).toBe(false);
    menu.hide();
    expect(menu.root.inert).toBe(true);
    menu.show({ token: { id: 'token-1', name: 'Mannequin 1' } });
    expect(menu.root.inert).toBe(false);
  });
});
