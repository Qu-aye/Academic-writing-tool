import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  createWorkspace,
  deleteWorkspace,
  listWorkspaces,
  removeWorkspaceMember,
  upsertWorkspaceMember,
} from '../api/workspaces';
import { useAuth } from '../context/AuthContext';
import { useDocument } from '../context/DocumentContext';
import type { Workspace, WorkspaceRole } from '../types';

export function WorkspacesPanel() {
  const { user, getIdToken } = useAuth();
  const { activeWorkspaceId, setActiveWorkspaceId, setActiveDocumentId } = useDocument();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [memberUidByWorkspace, setMemberUidByWorkspace] = useState<Record<string, string>>({});
  const [memberRoleByWorkspace, setMemberRoleByWorkspace] = useState<Record<string, WorkspaceRole>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadWorkspaces = useCallback(async () => {
    if (!user) {
      setWorkspaces([]);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const data = await listWorkspaces({ getIdToken });
      setWorkspaces(data.workspaces);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load workspaces.');
    } finally {
      setLoading(false);
    }
  }, [getIdToken, user]);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  if (!user) {
    return null;
  }

  const handleCreateWorkspace = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;

    setCreating(true);
    setError(null);
    try {
      const { workspace } = await createWorkspace(trimmed, { getIdToken });
      setWorkspaces((prev) => [workspace, ...prev]);
      setNewName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create workspace.');
    } finally {
      setCreating(false);
    }
  };

  const handleAddMember = async (workspaceId: string) => {
    const memberId = (memberUidByWorkspace[workspaceId] ?? '').trim();
    if (!memberId) return;
    const role = memberRoleByWorkspace[workspaceId] ?? 'editor';

    setError(null);
    try {
      const { workspace } = await upsertWorkspaceMember(workspaceId, memberId, role, {
        getIdToken,
      });
      setWorkspaces((prev) =>
        prev.map((item) => (item.workspaceId === workspaceId ? workspace : item)),
      );
      setMemberUidByWorkspace((prev) => ({ ...prev, [workspaceId]: '' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add member.');
    }
  };

  const handleRemoveMember = async (workspaceId: string, memberId: string) => {
    setError(null);
    try {
      await removeWorkspaceMember(workspaceId, memberId, { getIdToken });
      setWorkspaces((prev) =>
        prev.map((item) =>
          item.workspaceId === workspaceId
            ? { ...item, members: item.members.filter((m) => m.userId !== memberId) }
            : item,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove member.');
    }
  };

  const handleDeleteWorkspace = async (workspaceId: string) => {
    setError(null);
    try {
      await deleteWorkspace(workspaceId, { getIdToken });
      setWorkspaces((prev) => prev.filter((item) => item.workspaceId !== workspaceId));
      if (activeWorkspaceId === workspaceId) {
        setActiveWorkspaceId(null);
        setActiveDocumentId(null);
      }
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete workspace.');
    }
  };

  return (
    <div className="workspaces-section">
      <div className="workspaces-section__header">
        <div>
          <h2>Shared Workspaces</h2>
          <p>Collaborate with classmates by switching into a shared workspace.</p>
        </div>
        <button
          type="button"
          className={
            activeWorkspaceId === null
              ? 'ghost-button ghost-button--accent'
              : 'ghost-button'
          }
          onClick={() => {
            setActiveWorkspaceId(null);
            setActiveDocumentId(null);
          }}
        >
          Personal drafts
        </button>
      </div>

      <form className="workspace-create-form" onSubmit={handleCreateWorkspace}>
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New group project workspace name..."
          maxLength={120}
          required
        />
        <button type="submit" className="ghost-button" disabled={creating || !newName.trim()}>
          {creating ? 'Creating...' : 'Create workspace'}
        </button>
      </form>

      {error && <p className="form-error">{error}</p>}

      {loading ? (
        <p className="upload-status">Loading workspaces...</p>
      ) : workspaces.length === 0 ? (
        <p className="upload-status">No shared workspaces yet. Create one above for group projects.</p>
      ) : (
        <ul className="workspace-list">
          {workspaces.map((ws) => {
            const isOwner = ws.ownerId === user.uid;
            const isSelected = activeWorkspaceId === ws.workspaceId;

            return (
              <li key={ws.workspaceId} className="workspace-card">
                <div className="workspace-card__top">
                  <div>
                    <strong>{ws.name}</strong>
                    <small>{ws.members.length} member{ws.members.length === 1 ? '' : 's'}</small>
                  </div>
                  <div className="workspace-card__actions">
                    <button
                      type="button"
                      className={isSelected ? 'ghost-button ghost-button--accent' : 'ghost-button'}
                      onClick={() => {
                        setActiveWorkspaceId(isSelected ? null : ws.workspaceId);
                        setActiveDocumentId(null);
                      }}
                    >
                      {isSelected ? 'Active' : 'Use workspace'}
                    </button>
                    {isOwner &&
                      (confirmDeleteId === ws.workspaceId ? (
                        <div className="inline-confirm">
                          <button
                            type="button"
                            className="ghost-button ghost-button--danger"
                            onClick={() => void handleDeleteWorkspace(ws.workspaceId)}
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            className="ghost-button"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="ghost-button"
                          onClick={() => setConfirmDeleteId(ws.workspaceId)}
                        >
                          Delete
                        </button>
                      ))}
                  </div>
                </div>

                {isOwner && (
                  <div className="workspace-members-controls">
                    <input
                      type="text"
                      value={memberUidByWorkspace[ws.workspaceId] ?? ''}
                      onChange={(e) =>
                        setMemberUidByWorkspace((prev) => ({
                          ...prev,
                          [ws.workspaceId]: e.target.value,
                        }))
                      }
                      placeholder="Teammate Firebase UID"
                    />
                    <select
                      value={memberRoleByWorkspace[ws.workspaceId] ?? 'editor'}
                      onChange={(e) =>
                        setMemberRoleByWorkspace((prev) => ({
                          ...prev,
                          [ws.workspaceId]: e.target.value as WorkspaceRole,
                        }))
                      }
                      aria-label="Member role"
                    >
                      <option value="editor">Editor</option>
                      <option value="viewer">Viewer</option>
                    </select>
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => void handleAddMember(ws.workspaceId)}
                    >
                      Add member
                    </button>
                  </div>
                )}

                {ws.members.length > 1 && (
                  <div className="workspace-member-tags">
                    {ws.members.map((member) => (
                      <span key={member.userId} className="workspace-member-tag">
                        {member.userId === user.uid ? 'You' : member.userId} ({member.role})
                        {isOwner && member.userId !== ws.ownerId && (
                          <button
                            type="button"
                            onClick={() => void handleRemoveMember(ws.workspaceId, member.userId)}
                            aria-label={`Remove ${member.userId}`}
                          >
                            ×
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
