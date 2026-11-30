'use client';

import { useEffect, useMemo, useRef } from 'react';
import type { MapEndpoint } from '@keel/core';
import { groupEndpoints } from '../lib/endpointView';

interface Props {
  endpoints: MapEndpoint[];
  onOpen: (id: string) => void;
  onClose: () => void;
}

/** The header's route list, grouped by controller. Esc or a click outside closes it. */
export function EndpointList({ endpoints, onOpen, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => groupEndpoints(endpoints), [endpoints]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      // The toggle button handles its own clicks.
      if (ref.current && t && !ref.current.contains(t) && !t.closest('.endpoints-toggle')) onClose();
    };
    // Capture phase: runs before the page's Esc handler, which then sees defaultPrevented.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onClose();
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);

  return (
    <div className="endpoint-list" role="dialog" aria-label="Endpoints" ref={ref}>
      {groups.map((g) => (
        <section key={g.typeId} aria-label={g.name}>
          <h4 title={g.typeId}>{g.name}</h4>
          <ul>
            {g.endpoints.map((e) => (
              <li key={e.id}>
                <button type="button" className="endpoint-link" onClick={() => onOpen(e.id)} title={e.id}>
                  <span className={`http http-${e.httpMethod.toLowerCase()}`}>{e.httpMethod}</span> {e.route}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
