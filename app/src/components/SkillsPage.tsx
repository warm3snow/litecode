import { useEffect, useState } from 'react';
import { AlertTriangle, ChevronLeft, Download, Loader2, Pencil, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import type { LocalSkill, Skill } from '../lib/types';

export interface SkillsPageProps {
  skills: Skill[];
  onBack: () => void;
  onCreate: (input: { name: string; description: string; content: string }) => Promise<void>;
  onUpdate: (id: string, input: { name: string; description: string; content: string }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onLoadLocal: () => Promise<LocalSkill[]>;
  onImport: (sourcePath: string) => Promise<void>;
}

type Mode = 'list' | 'create' | 'edit' | 'import';
type SkillFilter = 'all' | 'bound' | 'unbound' | 'files';

const PROVIDER_LABEL: Record<string, string> = {
  universal: '~/.agents/skills',
};

export function SkillsPage({
  skills,
  onBack,
  onCreate,
  onUpdate,
  onDelete,
  onLoadLocal,
  onImport,
}: SkillsPageProps) {
  const [mode, setMode] = useState<Mode>('list');
  const [editing, setEditing] = useState<Skill | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [localSkills, setLocalSkills] = useState<LocalSkill[] | null>(null);
  const [localLoading, setLocalLoading] = useState(false);
  const [selectedLocal, setSelectedLocal] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SkillFilter>('all');

  useEffect(() => {
    if (mode !== 'import' || localSkills !== null) return;
    setLocalLoading(true);
    setError('');
    onLoadLocal()
      .then((list) => setLocalSkills(list))
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLocalLoading(false));
  }, [mode, localSkills, onLoadLocal]);

  const resetForm = () => {
    setName('');
    setDescription('');
    setContent('');
    setEditing(null);
    setError('');
  };

  const openCreate = () => {
    resetForm();
    setNotice('');
    setMode('create');
  };

  const openEdit = (skill: Skill) => {
    setEditing(skill);
    setName(skill.name);
    setDescription(skill.description);
    setContent(skill.content);
    setError('');
    setNotice('');
    setMode('edit');
  };

  const openImport = () => {
    setError('');
    setNotice('');
    setSelectedLocal(new Set());
    setMode('import');
  };

  const backToList = () => {
    setError('');
    setNotice('');
    setDeleteId(null);
    setMode('list');
  };

  const save = async () => {
    if (!name.trim()) {
      setError('Please enter a Skill name');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (mode === 'create') {
        await onCreate({ name: name.trim(), description: description.trim(), content });
      } else if (editing) {
        await onUpdate(editing.id, { name: name.trim(), description: description.trim(), content });
      }
      resetForm();
      setMode('list');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (skill: Skill) => {
    if (deleteId !== skill.id) {
      setDeleteId(skill.id);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onDelete(skill.id);
      setDeleteId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleLocal = (sourcePath: string) => {
    setSelectedLocal((prev) => {
      const next = new Set(prev);
      if (next.has(sourcePath)) next.delete(sourcePath);
      else next.add(sourcePath);
      return next;
    });
  };

  const existingNames = new Set(skills.map((skill) => skill.name.toLowerCase()));
  const normalizedQuery = query.trim().toLowerCase();
  const filteredSkills = skills.filter((skill) => {
    if (filter === 'bound' && skill.agent_count === 0) return false;
    if (filter === 'unbound' && skill.agent_count > 0) return false;
    if (filter === 'files' && skill.file_count === 0) return false;
    if (!normalizedQuery) return true;
    return (
      skill.name.toLowerCase().includes(normalizedQuery) ||
      skill.description.toLowerCase().includes(normalizedQuery)
    );
  });
  const filterOptions: Array<{ id: SkillFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'bound', label: 'Bound to Agents' },
    { id: 'unbound', label: 'Unbound' },
    { id: 'files', label: 'With files' },
  ];

  const importSelected = async () => {
    if (selectedLocal.size === 0) return;
    setBusy(true);
    setError('');
    const failures: string[] = [];
    let imported = 0;
    for (const sourcePath of selectedLocal) {
      try {
        await onImport(sourcePath);
        imported++;
      } catch (err) {
        failures.push(`${sourcePath.split('/').pop() ?? sourcePath}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setBusy(false);
    setSelectedLocal(new Set());
    setLocalSkills(null);
    if (failures.length > 0) {
      setError(`Imported ${imported}, failed ${failures.length}: ${failures.join('; ')}`);
    } else {
      setNotice(`Imported ${imported} Skill${imported === 1 ? '' : 's'}`);
      setMode('list');
    }
  };

  const title =
    mode === 'create'
      ? 'New Skill'
      : mode === 'edit'
        ? 'Edit Skill'
        : mode === 'import'
          ? 'Import Local Skills'
          : 'Skills Library';

  const eyebrow =
    mode === 'create'
      ? 'NEW SKILL / DEFINE A REUSABLE WORKFLOW'
      : mode === 'edit'
        ? 'EDIT SKILL'
        : mode === 'import'
          ? 'LOCAL SKILLS / IMPORT FROM ~/.agents/skills'
          : 'SKILLS LIBRARY / CAPABILITIES FOR AGENTS';

  const subtitle =
    mode === 'list'
      ? `${skills.length} Skill${skills.length === 1 ? '' : 's'} in the library. Bound Skills are passed to Agents with descriptions and local paths at runtime.`
      : mode === 'create'
        ? 'Define a SKILL.md workflow that any Agent can bind and use.'
        : mode === 'edit'
          ? 'Update the name, description, or SKILL.md content.'
          : 'Pick Skills from the shared ~/.agents/skills directory to add to the library.';

  return (
    <div className="view skills-page">
      <header className="page-head">
        <div className="page-head-copy">
          <div className="eyebrow">{eyebrow}</div>
          <h1>{title}</h1>
          <p className="page-sub">{subtitle}</p>
        </div>
        <div className="page-head-side">
          {mode === 'list' ? (
            <>
              <button className="btn ghost" onClick={onBack} type="button">
                <ChevronLeft size={15} /> Back to Agents
              </button>
              <button className="btn ghost" onClick={openImport} type="button">
                <Download size={15} /> Import Local
              </button>
              <button className="btn primary" onClick={openCreate} type="button">
                <Plus size={15} /> New Skill
              </button>
            </>
          ) : mode === 'import' ? (
            <>
              <button className="btn ghost" onClick={backToList} type="button" disabled={busy}>
                <ChevronLeft size={14} /> Back
              </button>
              <button
                className="btn primary"
                onClick={() => void importSelected()}
                type="button"
                disabled={busy || selectedLocal.size === 0}
              >
                <Download size={14} /> {busy ? 'Importing…' : `Import${selectedLocal.size > 0 ? ` (${selectedLocal.size})` : ''}`}
              </button>
            </>
          ) : (
            <>
              <button
                className="btn ghost"
                onClick={() => {
                  resetForm();
                  setMode('list');
                }}
                type="button"
                disabled={busy}
              >
                Cancel
              </button>
              <button className="btn primary" onClick={() => void save()} type="button" disabled={busy}>
                {busy ? 'Saving…' : mode === 'create' ? 'Create Skill' : 'Save Changes'}
              </button>
            </>
          )}
        </div>
      </header>

      {error && (
        <div className="form-error skills-error">
          <AlertTriangle size={14} /> {error}
        </div>
      )}
      {notice && mode === 'list' && <div className="muted-note skills-notice">{notice}</div>}

      {mode === 'list' && (
        <div className="skills-manager">
          {skills.length > 0 && (
            <div className="skills-filter-bar">
              <div className="skills-search">
                <Search size={14} />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Filter Skills by name or description"
                />
              </div>
              <div className="skills-filter-chips">
                {filterOptions.map((option) => (
                  <button
                    key={option.id}
                    className={`skills-filter-chip ${filter === option.id ? 'active' : ''}`}
                    onClick={() => setFilter(option.id)}
                    type="button"
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <span className="skills-filter-count">
                {filteredSkills.length} of {skills.length}
              </span>
            </div>
          )}
          {skills.length === 0 ? (
            <div className="skills-empty">
              <Sparkles size={26} strokeWidth={1.4} />
              <strong>No Skills yet</strong>
              <span>Create a SKILL.md workflow, or import one from ~/.agents/skills.</span>
            </div>
          ) : filteredSkills.length === 0 ? (
            <div className="skills-empty">
              <Search size={24} strokeWidth={1.4} />
              <strong>No Skills match these filters</strong>
              <span>Try another search or switch back to All.</span>
              <button
                className="btn ghost"
                onClick={() => {
                  setQuery('');
                  setFilter('all');
                }}
                type="button"
              >
                Clear filters
              </button>
            </div>
          ) : (
            <ul className="skills-list">
              {filteredSkills.map((skill) => (
                <li key={skill.id} className="skills-row">
                  <span className="skills-row-icon">
                    <Sparkles size={15} />
                  </span>
                  <div className="skills-row-main">
                    <div className="skills-row-title">
                      {skill.name}
                      {skill.agent_count > 0 && (
                        <span className="tag">
                          {skill.agent_count} agent{skill.agent_count === 1 ? '' : 's'}
                        </span>
                      )}
                      {skill.file_count > 0 && (
                        <span className="tag">
                          {skill.file_count} supporting file{skill.file_count === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                    <div className="skills-row-desc">{skill.description || 'No description yet.'}</div>
                  </div>
                  <div className="skills-row-actions">
                    <button className="text-btn" onClick={() => openEdit(skill)} type="button">
                      <Pencil size={13} /> Edit
                    </button>
                    <button
                      className="text-btn danger-hover"
                      onClick={() => void remove(skill)}
                      onBlur={() => setDeleteId(null)}
                      disabled={busy}
                      type="button"
                    >
                      <Trash2 size={13} /> {deleteId === skill.id ? 'Confirm Delete' : 'Delete'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {(mode === 'create' || mode === 'edit') && (
        <form
          className="form skills-editor"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="form-row">
            <label className="field grow">
              <span className="field-label">Name</span>
              <input
                className="input"
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. frontend-design"
              />
            </label>
            <label className="field grow">
              <span className="field-label">Description</span>
              <input
                className="input"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Describe in one sentence when to use this Skill"
              />
            </label>
          </div>
          <label className="field">
            <span className="field-label">Content / SKILL.md</span>
            <textarea
              className="textarea mono-input skill-content-input"
              rows={16}
              value={content}
              onChange={(event) => setContent(event.target.value)}
              placeholder={'# Workflow Instructions\n\nDescribe when to use it, the steps, and acceptance criteria. At runtime the Agent reads SKILL.md from its local path.'}
            />
            <span className="field-note">
              Markdown supported. Existing YAML frontmatter is preserved; missing name / description fields are filled in when writing to the run directory.
            </span>
          </label>
        </form>
      )}

      {mode === 'import' && (
        <div className="skills-import">
          <p className="skills-import-hint">
            Import SKILL.md and supporting files from the shared ~/.agents/skills directory, then bind them to any Agent.
          </p>
          <div className="skill-picker">
            <div className="skill-picker-list">
              {localLoading ? (
                <div className="skill-picker-empty">
                  <Loader2 size={14} className="spin" /> Scanning local Skills…
                </div>
              ) : !localSkills || localSkills.length === 0 ? (
                <div className="skill-picker-empty">No Skills found in ~/.agents/skills.</div>
              ) : (
                localSkills.map((skill) => {
                  const already = existingNames.has(skill.name.toLowerCase());
                  const selected = selectedLocal.has(skill.source_path);
                  return (
                    <button
                      key={skill.source_path}
                      className={`skill-picker-row ${selected ? 'selected' : ''}`}
                      onClick={() => !already && toggleLocal(skill.source_path)}
                      disabled={already}
                      type="button"
                    >
                      <span className={`skill-check ${selected ? 'checked' : ''}`}>
                        {selected && <span className="skill-check-dot" />}
                      </span>
                      <span className="skill-picker-main">
                        <span className="skill-picker-name">
                          {skill.name}
                          <span className="tag">{PROVIDER_LABEL[skill.provider] ?? skill.provider}</span>
                          {already && <span className="tag">Imported</span>}
                        </span>
                        <span className="skill-picker-desc">
                          {skill.description || skill.source_path}
                          {skill.file_count > 1 ? ` · ${skill.file_count} files` : ''}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
