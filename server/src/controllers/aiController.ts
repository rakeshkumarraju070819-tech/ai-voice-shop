import { Request, Response } from 'express';
import { uid } from '../middleware/auth';
import { createRealtimeSession, executeTool } from '../services/aiService';
import { getGeminiConfig } from '../services/geminiService';

export async function session(req: Request, res: Response) {
  res.json(await createRealtimeSession());
}

/**
 * The client derives the WebSocket URL from its configured API origin, avoiding
 * trust in the incoming Host header. Its JWT is sent in the WebSocket subprotocol.
 */
export async function geminiSession(req: Request, res: Response) {
  const { model } = getGeminiConfig(); // throws 503 if key not set
  res.json({ model });
}

export async function tool(req: Request, res: Response) {
  res.json(await executeTool(uid(req), req.params.name, req.body?.args ?? req.body));
}
