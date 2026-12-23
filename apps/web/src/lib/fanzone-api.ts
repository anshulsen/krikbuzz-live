import { apiRequest } from './api'

export type PredictionBucket = '0-5' | '6-10' | '11+'
export type UserPrediction = { id: string; innings: number; over: number; bucket: PredictionBucket; points: number; status: 'PENDING' | 'SETTLED'; submittedAt: string; settledAt?: string | null }
export type LeaderboardEntry = { displayName: string; points: number; rank: number }
export type ChatMessage = { id: string; user: { id: string; displayName: string }; text: string; createdAt: string }
export type ChatHistory = { messages: ChatMessage[]; nextCursor: string | null }
export type MatchAnswer = { supported: true; answer: string; claims: Array<{ factId: string; value: unknown; text: string }> }

function auth(token: string): HeadersInit { return { Authorization: `Bearer ${token}` } }

export async function getMyPrediction(token: string, matchId: string, innings: number, over: number) {
  const query = new URLSearchParams({ innings: String(innings), over: String(over) })
  return apiRequest<{ prediction: UserPrediction | null }>(`/api/matches/${encodeURIComponent(matchId)}/predictions?${query}`, { headers: auth(token) })
}
export async function submitPrediction(token: string, matchId: string, input: { innings: number; over: number; bucket: PredictionBucket }) {
  return apiRequest<{ prediction: UserPrediction }>(`/api/matches/${encodeURIComponent(matchId)}/predictions`, { method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
}
export async function getLeaderboard(token: string, matchId: string) {
  return apiRequest<{ leaderboard: LeaderboardEntry[] }>(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`, { headers: auth(token) })
}
export async function getChatHistory(matchId: string, limit = 50, cursor?: string) {
  const query = new URLSearchParams({ limit: String(limit) })
  if (cursor) query.set('cursor', cursor)
  return apiRequest<ChatHistory>(`/api/matches/${encodeURIComponent(matchId)}/chat?${query}`)
}
export async function sendChatMessage(token: string, matchId: string, text: string) {
  return apiRequest<{ message: ChatMessage }>(`/api/matches/${encodeURIComponent(matchId)}/chat`, { method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })
}
export async function askMatch(token: string, matchId: string, question: string) {
  return apiRequest<MatchAnswer>(`/api/matches/${encodeURIComponent(matchId)}/ask`, { method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ question }) })
}
