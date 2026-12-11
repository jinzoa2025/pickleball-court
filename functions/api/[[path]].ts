// Cloudflare Pages Function: every /api/* request goes to the PickleHub API with the D1 binding DB.
import { handle, type Env } from '../../src/server/api'

export const onRequest = (context: { request: Request; env: Env }) => handle(context.request, context.env)
