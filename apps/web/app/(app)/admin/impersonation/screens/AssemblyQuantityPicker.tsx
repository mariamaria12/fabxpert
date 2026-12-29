import { assemblyDoneForActivity, assemblyRemainingForActivity } from '@fabxpert/shared';
import { TICK_GRID_LIMIT, type AssemblySelection } from '../utils/assemblyUtils';

interface AssemblyQuantityPickerProps {
  entry: AssemblySelection;
  activityId: string;
  onChangeQuantity: (assemblyId: string, quantity: number) => void;
}

function TickIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5 12.5l4.5 4.5L19 7"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** How many pieces of one picked assembly were done: tick boxes, or a counter for many. */
export function AssemblyQuantityPicker({
  entry,
  activityId,
  onChangeQuantity,
}: AssemblyQuantityPickerProps) {
  const { assembly, quantity } = entry;
  const doneBefore = assemblyDoneForActivity(assembly, activityId);
  const capacity = assemblyRemainingForActivity(assembly, activityId);
  const previousTicks = Math.min(doneBefore, assembly.quantity);

  /**
   * Tapping the fourth box means "I did four", so it fills one to four. Tapping
   * the last filled box again clears it — that is the way back down. There is no
   * box past what is left on the list, so nothing can be reported over it.
   */
  function handleTick(index: number) {
    onChangeQuantity(assembly.id, quantity === index ? index - 1 : index);
  }

  return (
    <>
      {capacity <= TICK_GRID_LIMIT ? (
        <div className="assembly-tick-row">
          {Array.from({ length: previousTicks }, (_, index) => (
            <span
              key={`previous-${index}`}
              className="assembly-tick assembly-tick-previous"
              aria-hidden="true"
            >
              <TickIcon />
            </span>
          ))}

          {Array.from({ length: capacity }, (_, index) => {
            const position = index + 1;
            const isOn = position <= quantity;

            return (
              <button
                key={`open-${position}`}
                type="button"
                className={`assembly-tick${isOn ? ' assembly-tick-on' : ''}`}
                aria-pressed={isOn}
                aria-label={`Bucata ${position} din ${capacity} rămase`}
                onClick={() => handleTick(position)}
              >
                <TickIcon />
              </button>
            );
          })}

        </div>
      ) : (
        <div className="assembly-stepper">
          <button
            type="button"
            className="assembly-stepper-button"
            aria-label="O bucată mai puțin"
            disabled={quantity === 0}
            onClick={() => onChangeQuantity(assembly.id, Math.max(0, quantity - 1))}
          >
            −
          </button>
          <span className="assembly-stepper-value">{quantity}</span>
          <button
            type="button"
            className="assembly-stepper-button"
            aria-label="O bucată în plus"
            disabled={quantity >= capacity}
            onClick={() => onChangeQuantity(assembly.id, Math.min(capacity, quantity + 1))}
          >
            +
          </button>
        </div>
      )}

      <div className="assembly-qty-foot">
        <span>
          {doneBefore > 0 ? (
            <>
              {doneBefore} {doneBefore === 1 ? 'făcută' : 'făcute'} înainte ·{' '}
            </>
          ) : null}
          <span className="assembly-qty-now">
            {quantity} {quantity === 1 ? 'bifată' : 'bifate'} acum
          </span>
          {capacity > TICK_GRID_LIMIT ? <> din {capacity} rămase</> : null}
        </span>

        {capacity > 0 && quantity === capacity ? (
          <span className="assembly-chip assembly-chip-complete">gata tot</span>
        ) : capacity > 1 ? (
          <button
            type="button"
            className="assembly-qty-all"
            onClick={() => onChangeQuantity(assembly.id, capacity)}
          >
            Toate rămase
          </button>
        ) : null}
      </div>
    </>
  );
}
