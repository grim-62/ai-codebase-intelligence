import { useEffect, useMemo, useState } from 'react';
import { getRepos, createRepo, getRepoUsage, syncRepo } from '../services/api';
import ChatWindow from '../components/chat/ChatWindow.jsx';

function statusBadgeClasses(status) {
  if (status === 'ready') return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
  if (status === 'failed') return 'bg-rose-500/10 text-rose-700 dark:text-rose-300';
  return 'bg-sky-500/10 text-sky-700 dark:text-sky-300';
}

function Dashboard() {
  const [repos, setRepos] = useState([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [creating, setCreating] = useState(false);
  const [githubUrl, setGithubUrl] = useState('');
  const [selectedRepoId, setSelectedRepoId] = useState('');
  const [error, setError] = useState('');
  const [usage, setUsage] = useState(null);
  const [loadingUsage, setLoadingUsage] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const loadRepos = async () => {
    try {
      setLoadingRepos(true);
      setError('');
      const data = await getRepos();
      setRepos(data);
      if (!selectedRepoId && data.length > 0) {
        setSelectedRepoId(data[0]._id);
      }
    } catch (err) {
      setError(err.message || 'Failed to load repositories');
    } finally {
      setLoadingRepos(false);
    }
  };

  useEffect(() => {
    loadRepos();
  }, []);

  useEffect(() => {
    const fetchUsage = async () => {
      if (!selectedRepoId) return;
      try {
        setLoadingUsage(true);
        const data = await getRepoUsage(selectedRepoId);
        setUsage(data);
      } catch {
        setUsage(null);
      } finally {
        setLoadingUsage(false);
      }
    };

    fetchUsage();
  }, [selectedRepoId]);

  const handleCreateRepo = async (e) => {
    e.preventDefault();
    if (!githubUrl.trim()) return;

    try {
      setCreating(true);
      setError('');
      await createRepo(githubUrl.trim());
      setGithubUrl('');
      await loadRepos();
    } catch (err) {
      setError(err.message || 'Failed to create repo');
    } finally {
      setCreating(false);
    }
  };

  const selectedRepo = repos.find((r) => r._id === selectedRepoId) || null;
  const repoReady = selectedRepo && selectedRepo.status === 'ready';
  const repoBusy = selectedRepo && ['pending', 'indexing', 'chunked', 'embedding'].includes(selectedRepo.status);

  const usageTotals = useMemo(() => {
    return usage?.totals || null;
  }, [usage]);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/40">
        <h2 className="text-base font-semibold">Repositories</h2>
        <form onSubmit={handleCreateRepo} className="mt-4 space-y-3">
          <label>
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              GitHub URL
            </span>
            <input
              className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none ring-0 placeholder:text-slate-400 focus:border-sky-400 focus:ring-2 focus:ring-sky-200 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-sky-500 dark:focus:ring-sky-900/40"
              type="url"
              placeholder="https://github.com/user/repo"
              value={githubUrl}
              onChange={(e) => setGithubUrl(e.target.value)}
            />
          </label>
          <div className="flex gap-2">
            <button
              className="inline-flex items-center justify-center rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
              type="submit"
              disabled={creating}
            >
              {creating ? 'Adding…' : 'Add Repo'}
            </button>
            <button
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-800 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-900"
              type="button"
              onClick={loadRepos}
              disabled={loadingRepos}
            >
              Refresh
            </button>
          </div>
        </form>
        {error && <p className="mt-3 text-sm text-rose-600 dark:text-rose-300">{error}</p>}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/40">
        <h2 className="text-base font-semibold">Repo Status</h2>
        {loadingRepos && <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Loading repositories…</p>}
        {!loadingRepos && repos.length === 0 && (
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            No repos yet. Add one using the form above.
          </p>
        )}
        {!loadingRepos && repos.length > 0 && (
          <div className="mt-4 space-y-3">
            <select
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-200 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-sky-500 dark:focus:ring-sky-900/40"
              value={selectedRepoId}
              onChange={(e) => setSelectedRepoId(e.target.value)}
            >
              {repos.map((repo) => (
                <option key={repo._id} value={repo._id}>
                  {repo.name} ({repo.status})
                </option>
              ))}
            </select>
            {selectedRepo && (
              <div className="flex items-center gap-3">
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold uppercase tracking-wide ${statusBadgeClasses(
                    selectedRepo.status
                  )}`}
                >
                  {selectedRepo.status || 'pending'}
                </span>
                <span className="text-sm text-slate-600 dark:text-slate-300">
                  Files: {selectedRepo.totalFiles ?? 0} · Chunks: {selectedRepo.chunkCount ?? 0}
                </span>
                <button
                  type="button"
                  disabled={!selectedRepo || repoBusy || syncing}
                  onClick={async () => {
                    if (!selectedRepo) return;
                    try {
                      setSyncing(true);
                      await syncRepo(selectedRepo._id);
                      await loadRepos();
                    } catch (err) {
                      setError(err.message || 'Failed to sync repo');
                    } finally {
                      setSyncing(false);
                    }
                  }}
                  className="ml-auto inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-900"
                >
                  {syncing ? 'Syncing…' : 'Sync Repo'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/40">
        <h2 className="text-base font-semibold">Usage (Tokens + Cost)</h2>
        {!selectedRepo && (
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            Select a repo to view usage.
          </p>
        )}
        {selectedRepo && loadingUsage && (
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Loading usage…</p>
        )}
        {selectedRepo && !loadingUsage && usageTotals && (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <div className="text-xs font-medium text-slate-600 dark:text-slate-300">Queries</div>
              <div className="mt-1 text-lg font-semibold">{usageTotals.totalQueries ?? 0}</div>
            </div>
            <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <div className="text-xs font-medium text-slate-600 dark:text-slate-300">Total tokens</div>
              <div className="mt-1 text-lg font-semibold">{usageTotals.totalTokens ?? 0}</div>
            </div>
            <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <div className="text-xs font-medium text-slate-600 dark:text-slate-300">Est. cost (USD)</div>
              <div className="mt-1 text-lg font-semibold">
                {(usageTotals.totalCostUsd ?? 0).toFixed(4)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <div className="text-xs font-medium text-slate-600 dark:text-slate-300">Avg response</div>
              <div className="mt-1 text-lg font-semibold">
                {Math.round(usageTotals.avgResponseTimeMs ?? 0)} ms
              </div>
            </div>
          </div>
        )}
        {selectedRepo && !loadingUsage && usage?.cache && (
          <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">
            Cache hit rate:{' '}
            <span className="font-semibold">
              {Math.round((usage.cache.hitRate || 0) * 100)}%
            </span>{' '}
            (hits: {usage.cache.hits || 0}, misses: {usage.cache.misses || 0})
          </p>
        )}
        {selectedRepo && !loadingUsage && !usageTotals && (
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            No usage data yet. Ask a question to generate usage records.
          </p>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/40">
        <h2 className="text-base font-semibold">RAG Chat</h2>
        {!selectedRepo && (
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            Select a repo to start querying.
          </p>
        )}
        {selectedRepo && !repoReady && (
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            Repo is currently <span className="font-semibold">{selectedRepo.status}</span>. Queries are enabled once
            status is <span className="font-semibold">ready</span>.
          </p>
        )}
        {selectedRepo && <div className="mt-4"><ChatWindow repo={selectedRepo} disabled={!repoReady} /></div>}
      </div>
    </div>
  );
}

export default Dashboard;

