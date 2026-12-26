import { startThreeDMockServer } from "../lib/openrouter-3d-mock";

const port = Number(process.env.MOCK_3D_PORT || 4013);

async function main() {
  const mock = await startThreeDMockServer({ port, completeAfterPolls: 2 });
  console.log(`Mock OpenRouter 3D API listening at ${mock.baseUrl}`);
  console.log("Set OPENROUTER_API_BASE to that URL. No paid generation calls are made.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
