import type { SplitDirection } from './workspace';

export function SplitHandle({ direction, ratio, onChange }: {
  direction: SplitDirection;
  ratio: number;
  onChange: (next: number) => void;
}) {
  const stacked = direction === 'stacked';
  function update(value: number) {
    onChange(Math.max(20, Math.min(80, Math.round(value))));
  }

  return <div className="split-handle" tabIndex={0} role="separator" aria-label="Resize terminal panes"
    aria-orientation={stacked ? 'horizontal' : 'vertical'} aria-valuemin={20} aria-valuemax={80} aria-valuenow={ratio}
    onPointerDown={(event) => {
      if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={(event) => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const bounds = event.currentTarget.parentElement!.getBoundingClientRect();
      const fraction = stacked ? (event.clientY - bounds.top) / bounds.height : (event.clientX - bounds.left) / bounds.width;
      update(fraction * 100);
    }}
    onDoubleClick={() => update(50)}
    onKeyDown={(event) => {
      const previous = stacked ? 'ArrowUp' : 'ArrowLeft';
      const next = stacked ? 'ArrowDown' : 'ArrowRight';
      if (![previous, next, 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'Home') update(20);
      else if (event.key === 'End') update(80);
      else update(ratio + (event.key === next ? 5 : -5));
    }} />;
}
