import { useEffect, useRef, useState } from 'react';
import { CornerDownLeft, Search } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Modal } from './Modal';

export type PaletteCommand = {
  id: string;
  label: string;
  detail: string;
  keywords?: string;
  shortcut?: string;
  icon: LucideIcon;
  run: () => void;
};

export function CommandPalette({ commands, onDismiss, onDescribe }: {
  commands: PaletteCommand[];
  onDismiss: () => void;
  onDescribe: (request: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const highlighted = useRef<HTMLLIElement>(null);
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = commands.filter((command) => {
    const text = `${command.label} ${command.detail} ${command.keywords ?? ''}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  const selected = matches[Math.min(index, matches.length - 1)];

  useEffect(() => {
    highlighted.current?.scrollIntoView({ block: 'nearest' });
  }, [selected?.id]);

  function execute(command: PaletteCommand) {
    onDismiss();
    command.run();
  }

  return (
    <Modal className="palette-dialog" labelId="palette-title" onDismiss={onDismiss}>
      <header className="dialog-heading"><h2 id="palette-title">Command palette</h2><kbd>Esc</kbd></header>
      <div className="palette-search">
        <Search size={19} />
        <input data-initial-focus role="combobox" aria-label="Search commands" aria-autocomplete="list"
          aria-controls="palette-results" aria-expanded="true"
          aria-activedescendant={selected && `palette-${selected.id}`}
          placeholder="Search actions, shells, or projects…" value={query}
          onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter' && !selected && query.trim() && !event.repeat) {
              event.preventDefault(); onDescribe(query); return;
            }
            if (!matches.length) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const step = event.key === 'ArrowDown' ? 1 : -1;
              setIndex((previous) => (Math.min(previous, matches.length - 1) + step + matches.length) % matches.length);
            }
            if (event.key === 'Enter' && selected && !event.repeat) {
              event.preventDefault();
              execute(selected);
            }
          }} />
      </div>
      <ul className="palette-results" id="palette-results" role="listbox" aria-label="Matching commands">
        {matches.map((command, position) => (
          <li id={`palette-${command.id}`} key={command.id} role="option" aria-selected={command.id === selected?.id}
            ref={command.id === selected?.id ? highlighted : undefined}
            onMouseMove={() => setIndex(position)} onMouseDown={(event) => event.preventDefault()}
            onClick={() => execute(command)}>
            <command.icon size={17} /><div><strong>{command.label}</strong><span>{command.detail}</span></div>
            {command.shortcut && <kbd>{command.shortcut}</kbd>}
          </li>
        ))}
      </ul>
      {!matches.length && <p className="palette-empty" role="status">No matching commands.</p>}
      <footer className="dialog-footer palette-footer"><span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span><span><kbd><CornerDownLeft size={11} /></kbd> Run action</span><button className="secondary-button" onClick={() => onDescribe(query)}>Describe a task</button></footer>
    </Modal>
  );
}
