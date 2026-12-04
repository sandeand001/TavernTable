import {
  DICE_MODES,
  persistDice3DPreference,
  readDice3DPreference,
  resolveDice3D,
} from '../../config/DicePreferences.js';

export default class DiceSettings {
  constructor({ participantId = 'local', campaign, onMode = null }) {
    this.participantId = participantId;
    this.root = document.createElement('section');
    this.root.className = 'section';
    this.root.setAttribute('aria-label', 'Dice settings');
    this.root.innerHTML = `<div class="section-title">Dice</div>
      <label><input type="checkbox" aria-label="3D dice for my rolls"> 3D dice for my rolls</label>
      <output aria-label="Dice setting status" role="status"></output>`;
    this.preference = this.root.querySelector('input');
    this.preference.checked = readDice3DPreference(participantId);
    this.status = this.root.querySelector('output');
    this.preference.addEventListener('change', () => {
      persistDice3DPreference(this.preference.checked, participantId);
      this.update(this.campaign);
    });
    if (onMode) {
      const label = document.createElement('label');
      label.textContent = 'Campaign dice';
      this.mode = document.createElement('select');
      this.mode.setAttribute('aria-label', 'Campaign dice');
      ['Player choice', 'Force 3D on for everyone', 'Force 3D off for everyone'].forEach(
        (text, index) => {
          const option = document.createElement('option');
          option.value = DICE_MODES[index];
          option.textContent = text;
          this.mode.append(option);
        }
      );
      label.append(this.mode);
      this.root.insertBefore(label, this.status);
      this.mode.addEventListener('change', async () => {
        this.mode.disabled = true;
        this.status.textContent = '';
        try {
          this.update(await onMode(this.mode.value));
        } catch (error) {
          this.update(this.campaign);
          this.status.textContent = error.message;
        } finally {
          this.mode.disabled = false;
        }
      });
    }
    this.update(campaign);
  }

  update(campaign) {
    this.campaign = campaign;
    const overridden = (campaign?.diceMode ?? 'choice') !== 'choice';
    this.preference.checked = readDice3DPreference(this.participantId);
    if (this.mode) this.mode.value = campaign?.diceMode ?? 'choice';
    this.status.textContent = overridden
      ? `Campaign: 3D ${resolveDice3D(campaign) ? 'on' : 'off'}`
      : '';
  }

  destroy() {
    this.root.remove();
  }
}
