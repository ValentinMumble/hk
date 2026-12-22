import {Icon} from './Icon';
import type {Charge} from './useHeard';

/** Charges the CD player on the Pi's USB, or stops; lit while it charges. Nothing without a player to charge. */
export const ChargeKey = ({charge}: {charge: Charge | null}) =>
  charge && (
    <button
      type="button"
      className={`key worded ${charge.isCharging ? 'orange on' : ''}`}
      aria-label="Charge the CD player"
      aria-pressed={charge.isCharging}
      onClick={charge.toggle}
    >
      <Icon name="bolt" filled={charge.isCharging} />
      <span className="word">Charge</span>
    </button>
  );
