import type { ActivityDto } from '@fabxpert/shared';
import { AssemblyQuantityPicker } from './AssemblyQuantityPicker';
import {
  countWithNoun,
  formatAssemblyMeta,
  totalSelectedPieces,
  type AssemblySelection,
} from '../utils/assemblyUtils';

interface AssemblyQuantitiesProps {
  activity: ActivityDto;
  selection: AssemblySelection[];
  onChangeQuantity: (assemblyId: string, quantity: number) => void;
  onRemove: (assemblyId: string) => void;
  onAddMore: () => void;
  onContinue: () => void;
}

interface QuantityCardProps {
  entry: AssemblySelection;
  activityId: string;
  onChangeQuantity: (assemblyId: string, quantity: number) => void;
  onRemove: (assemblyId: string) => void;
}

function QuantityCard({ entry, activityId, onChangeQuantity, onRemove }: QuantityCardProps) {
  const { assembly } = entry;
  const meta = formatAssemblyMeta(assembly, { includeProfile: true, includeWeight: true });

  return (
    <div className="assembly-qty-card">
      <div className="assembly-qty-head">
        <div className="assembly-qty-head-body">
          <p className="assembly-mark assembly-qty-mark">{assembly.name}</p>
          {meta ? <p className="assembly-meta">{meta}</p> : null}
        </div>
        <button
          type="button"
          className="assembly-qty-remove"
          aria-label={`Scoate ${assembly.name} din pontaj`}
          onClick={() => onRemove(assembly.id)}
        >
          ✕
        </button>
      </div>

      <AssemblyQuantityPicker
        entry={entry}
        activityId={activityId}
        onChangeQuantity={onChangeQuantity}
      />
    </div>
  );
}

export function AssemblyQuantities({
  activity,
  selection,
  onChangeQuantity,
  onRemove,
  onAddMore,
  onContinue,
}: AssemblyQuantitiesProps) {
  const totalPieces = totalSelectedPieces(selection);
  /** Every card has to say how many — a selected assembly with zero is unfinished. */
  const emptyCards = selection.filter((entry) => entry.quantity === 0).length;
  const canContinue = selection.length > 0 && emptyCards === 0;

  return (
    <div className="flow-screen">
      <div className="flow-content">
        <h2 className="flow-heading">Verifică bucățile</h2>
        <p className="flow-subheading">Poți schimba numărul sau scoate un ansamblu.</p>

        <div className="assembly-qty-list">
          {selection.map((entry) => (
            <QuantityCard
              key={entry.assembly.id}
              entry={entry}
              activityId={activity.id}
              onChangeQuantity={onChangeQuantity}
              onRemove={onRemove}
            />
          ))}
        </div>

        <button type="button" className="flow-secondary-button" onClick={onAddMore}>
          + Adaugă alte ansamble
        </button>

        {emptyCards > 0 ? (
          <p className="assembly-missing-note" role="status">
            {emptyCards === 1
              ? 'Un ansamblu nu are nicio bucată bifată. Bifează-l sau scoate-l cu ✕.'
              : `${emptyCards} ansamble nu au nicio bucată bifată. Bifează-le sau scoate-le cu ✕.`}
          </p>
        ) : null}
      </div>

      <div className="flow-footer">
        <div className="assembly-footer-meta">
          <span>{countWithNoun(selection.length, 'ansamblu', 'ansamble')}</span>
          <span>{countWithNoun(totalPieces, 'bucată', 'bucăți')}</span>
        </div>
        <button
          type="button"
          className="flow-primary-button"
          disabled={!canContinue}
          onClick={onContinue}
        >
          Continuă la timp
        </button>
      </div>
    </div>
  );
}
