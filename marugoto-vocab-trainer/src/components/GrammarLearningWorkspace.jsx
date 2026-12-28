import React, { Suspense, lazy, useState } from 'react';
import { BunproWorkspace } from './BunproWorkspace.jsx';
import './bunpro.css';

const GrammarWorkspace = lazy(() =>
  import('./GrammarWorkspace.jsx').then((m) => ({
    default: m.GrammarWorkspace,
  })),
);
const ParticlesWorkspace = lazy(() =>
  import('./ParticlesWorkspace.jsx').then((m) => ({
    default: m.ParticlesWorkspace,
  })),
);

function SectionFallback() {
  return (
    <div className="workspace-loading" role="status">
      Đang tải…
    </div>
  );
}

export function GrammarLearningWorkspace() {
  const [section, setSection] = useState('patterns');
  const [group, setGroup] = useState('noun');
  return (
    <div className="grammar-learning">
      <nav className="grammar-tool-bar" aria-label="Nội dung ngữ pháp">
        {[
          ['patterns', 'Mẫu câu'],
          ['particles', 'Trợ từ & đuôi câu'],
          ['conjugation', 'Bảng chia từ'],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-current={section === id ? 'page' : undefined}
            onClick={() => setSection(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      <div key={section} className="view-stage">
        {section === 'patterns' && (
          <BunproWorkspace
            kind="GRAMMAR"
            onConjugation={(value) => {
              setGroup(value || 'noun');
              setSection('conjugation');
            }}
          />
        )}
        {section === 'conjugation' && (
          <Suspense fallback={<SectionFallback />}>
            <GrammarWorkspace initialGroupId={group} />
          </Suspense>
        )}
        {section === 'particles' && (
          <Suspense fallback={<SectionFallback />}>
            <ParticlesWorkspace />
          </Suspense>
        )}
      </div>
    </div>
  );
}
