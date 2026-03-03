import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000',
});

export async function getRepos() {
  const res = await api.get('/api/repos');
  return res.data;
}

export async function createRepo(githubUrl) {
  const res = await api.post('/api/repos', { githubUrl });
  return res.data;
}

export async function queryRepo(repoId, question) {
  const res = await api.post(`/api/repos/${repoId}/query`, { question });
  return res.data;
}

export async function getRepoUsage(repoId) {
  const res = await api.get(`/api/repos/${repoId}/usage`);
  return res.data;
}

export async function syncRepo(repoId) {
  const res = await api.post(`/api/repos/${repoId}/sync`);
  return res.data;
}

export async function getAdminMetrics() {
  const res = await api.get('/api/admin/metrics');
  return res.data;
}

export async function getAdminDailyMetrics(days = 7) {
  const res = await api.get('/api/admin/metrics/daily', { params: { days } });
  return res.data;
}

