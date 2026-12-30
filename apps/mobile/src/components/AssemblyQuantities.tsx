import { useEffect, useRef, useState } from 'react';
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

interface QuantityRowProps {
  entry: AssemblySelection;
  activityId: string;
  expanded: boolean;
  onToggle: () => void;
  onChangeQuantity: (assemblyId: string, quantity: number) => void;
  onRemove: (assemblyId: string) => void;
}

function ChevronIcon() {
  return (
    <svg
      className="assembly-qty-chevron"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M6 9l6 6 6-6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** One line per assembly; it opens to change the pieces or take it out. */
function QuantityRow({
  entry,
  activityId,
  expanded,
  onToggle,
  onChangeQuantity,
  onRemove,
}: QuantityRowProps) {
  const { assembly, quantity } = entry;
  const meta = formatAssemblyMeta(assembly, { includeProfile: true, includeWeight: true });
  const detailsId = `assembly-qty-${assembly.id}`;
  const rowRef = useRef<HTMLDivElement>(null);

  // Low on the screen a row would open under the footer, and the one closing
  // above it can push it out of view.
  useEffect(() => {
    if (expanded) {
      rowRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [expanded]);

  return (
    <div ref={rowRef} className="assembly-qty-row">
      <button
        type="button"
        className="assembly-qty-toggle"
        aria-expanded={expanded}
        aria-controls={expanded ? detailsId : undefined}
        onClick={onToggle}
      >
        <span className="assembly-mark assembly-qty-mark">{assembly.name}</span>
        <span className={`assembly-qty-count${quantity === 0 ? ' assembly-qty-count-empty' : ''}`}>
          {countWithNoun(quantity, 'bucată', 'bucăți')}
        </span>
        <ChevronIcon />
      </button>

      {expanded ? (
        <div id={detailsId} className="assembly-qty-details">
          {meta ? <p className="assembly-meta">{meta}</p> : null}
          <AssemblyQuantityPicker
            entry={entry}
            activityId={activityId}
            onChangeQuantity={onChangeQuantity}
          />
          <button
            type="button"
            className="assembly-qty-remove"
            aria-label={`Scoate ${assembly.name} din pontaj`}
            onClick={() => onRemove(assembly.id)}
          >
            Scoate din pontaj
          </button>
        </div>
      ) : null}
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
  /** One row open at a time, so the list stays short. */
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const totalPieces = totalSelectedPieces(selection);
  /** Every row has to say how many — a selected assembly with zero is unfinished. */
  const emptyRows = selection.filter((entry) => entry.quantity === 0).length;
  const canContinue = selection.length > 0 && emptyRows === 0;

  return (
    <div className="flow-screen">
      <div className="flow-content">
        <h2 className="flow-heading">Verifică bucățile</h2>
        <p className="flow-subheading">Apasă pe un ansamblu ca să-l modifici.</p>

        <div className="assembly-qty-list">
          {selection.map((entry) => (
            <QuantityRow
              key={entry.assembly.id}
              entry={entry}
              activityId={activity.id}
              expanded={expandedId === entry.assembly.id}
              onToggle={() =>
                setExpandedId((current) =>
                  current === entry.assembly.id ? null : entry.assembly.id,
                )
              }
              onChangeQuantity={onChangeQuantity}
              onRemove={onRemove}
            />
          ))}
        </div>

        <button type="button" className="flow-secondary-button" onClick={onAddMore}>
          + Adaugă alte ansamble
        </button>
      </div>

      <div className="flow-footer">
        {emptyRows > 0 ? (
          <p className="assembly-missing-note" role="status">
            {emptyRows === 1
              ? 'Un ansamblu nu are nicio bucată bifată. Deschide-l ca să bifezi sau să-l scoți.'
              : `${emptyRows} ansamble nu au nicio bucată bifată. Deschide-le ca să bifezi sau să le scoți.`}
          </p>
        ) : null}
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
