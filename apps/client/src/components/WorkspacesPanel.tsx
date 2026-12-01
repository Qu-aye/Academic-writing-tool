import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { createWorkspace, listWorkspaces } from '../api/workspaces';
import { useAuth } from '../context/AuthContext';
import type { Workspace } from '../types';

export function WorkspacesPanel() {
  const { user, getIdToken } = useAuth();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadWorkspaces = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const result = await listWorkspaces({ getIdToken });
      setWorkspaces(result.workspaces ?? []);
    } catch {
      setError('Unable to load your workspaces right now.');
      setWorkspaces([]);
    } finally {
      setLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    if (!user) {
      setWorkspaces([]);
      return;
    }

    void loadWorkspaces();
  }, [loadWorkspaces, user]);

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();

    if (!trimmed) {
      setError('Give the workspace a name first.');
      return;
    }

    setCreating(true);
    setError(null);

    try {
      const result = await createWorkspace(trimmed, { getIdToken });
      setWorkspaces((current) => [result.workspace, ...current]);
      setName('');
    } catch {
      setError('Unable to create that workspace right now.');
    } finally {
      setCreating(false);
    }
  };

  if (!user) {
    return null;
  }

  return (
    <section className="workspaces-section">
      <h2>Workspaces</h2>
      <p>Share documents with collaborators by grouping them into a workspace.</p>

      {error && <p className="form-error">{error}</p>}

      {loading ? (
        <p>Loading workspaces...</p>
      ) : workspaces.length === 0 ? (
        <p>No workspaces yet.</p>
      ) : (
        <ul>
          {workspaces.map((workspace) => (
            <li key={workspace.workspaceId}>
              <span>{workspace.name}</span>
              <small>
                {workspace.members.length} {workspace.members.length === 1 ? 'member' : 'members'}
              </small>
            </li>
          ))}
        </ul>
      )}

      <form className="workspaces-section__form" onSubmit={handleCreate}>
        <input
          type="text"
          value={name}
          maxLength={120}
          required
          placeholder="New workspace name"
          onChange={(event) => setName(event.target.value)}
        />
        <button className="ghost-button" type="submit" disabled={creating}>
          {creating ? 'Creating...' : 'Create workspace'}
        </button>
      </form>
    </section>
  );
}
