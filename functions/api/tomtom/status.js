import { currentBudget, dailyBudgetLimit } from '../../_lib/tomtomState.js';

export async function onRequestGet({ env }) {
  const hasKey = Boolean(env.TOMTOM_API_KEY);
  const b = currentBudget();
  return Response.json(
    { hasKey, dailyCount: b.count, budget: dailyBudgetLimit(env), date: b.date },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
