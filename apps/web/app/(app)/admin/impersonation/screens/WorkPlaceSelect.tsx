import { WORK_PLACE_LABELS, type WorkPlace } from '@fabxpert/shared';

interface WorkPlaceSelectProps {
  places: WorkPlace[];
  value: WorkPlace;
  onChange: (place: WorkPlace) => void;
}

/** "Unde lucrezi?" — decides which activities follow and whether a project is picked. */
export function WorkPlaceSelect({ places, value, onChange }: WorkPlaceSelectProps) {
  return (
    <div className="work-place">
      <p className="work-place-label" id="work-place-label">
        Unde lucrezi?
      </p>
      <div className="work-place-options" role="radiogroup" aria-labelledby="work-place-label">
        {places.map((place) => (
          <button
            key={place}
            type="button"
            role="radio"
            aria-checked={place === value}
            className={`work-place-option${place === value ? ' work-place-option-selected' : ''}`}
            onClick={() => onChange(place)}
          >
            {WORK_PLACE_LABELS[place]}
          </button>
        ))}
      </div>
    </div>
  );
}
