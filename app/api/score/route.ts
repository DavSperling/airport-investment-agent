import { checkAccess } from "../../../lib/access";
import { runTool } from "../../../lib/agent/tools";

// Recomputes a ranking with other weights. Pure code: no model call.
export async function POST(req: Request) {
  if (!checkAccess(req)) return Response.json({ error: "Invalid or missing access code" }, { status: 401 });
  try {
    return Response.json(await runTool("score_airports", await req.json()));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Invalid request" }, { status: 400 });
  }
}
