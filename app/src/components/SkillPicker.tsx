import { useMemo, useState } from 'react';
import { Check, Search } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import type { Skill } from '../lib/types';

interface SkillPickerListProps {
  skills: readonly Skill[];
  selectedIds: ReadonlySet<string>;
  onToggle: (skill: Skill) => void;
  loading?: boolean;
  emptyMessage?: string;
  noMatchMessage?: string;
}

export function SkillPickerList({
  skills,
  selectedIds,
  onToggle,
  loading = false,
  emptyMessage,
  noMatchMessage,
}: SkillPickerListProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const keyword = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!keyword) return skills;
    return skills.filter(
      (skill) =>
        skill.name.toLowerCase().includes(keyword) || skill.description.toLowerCase().includes(keyword),
    );
  }, [skills, keyword]);

  return (
    <div className="skill-picker">
      {skills.length > 0 && (
        <div className="skill-picker-search">
          <Search size={13} />
          <input
            className="skill-picker-search-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('Search Skills by name or description')}
          />
        </div>
      )}
      <div className="skill-picker-list">
        {loading ? (
          <div className="skill-picker-empty">{t('Loading Skills…')}</div>
        ) : skills.length === 0 ? (
          <div className="skill-picker-empty">{emptyMessage ?? t('No Skills available to bind yet.')}</div>
        ) : filtered.length === 0 ? (
          <div className="skill-picker-empty">{noMatchMessage ?? t('No matching Skills.')}</div>
        ) : (
          filtered.map((skill) => {
            const selected = selectedIds.has(skill.id);
            return (
              <button
                key={skill.id}
                className={`skill-picker-row ${selected ? 'selected' : ''}`}
                onClick={() => onToggle(skill)}
                type="button"
                aria-pressed={selected}
              >
                <span className={`skill-check ${selected ? 'checked' : ''}`}>
                  {selected && <Check size={11} />}
                </span>
                <span className="skill-picker-main">
                  <span className="skill-picker-name">{skill.name}</span>
                  {skill.description && <span className="skill-picker-desc">{skill.description}</span>}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
