/**
 * A fake SPARQL gateway.
 *
 * Tests supply N-Quads directly instead of running a triple store, so a test
 * failure points at the service rather than at query evaluation. The ingest
 * still goes through the real SPARQL protocol code path: POST with
 * `application/sparql-query`, and a `/health` request for the digest.
 *
 * The same fake also answers the blob mount that serves snapshot images, so a
 * test of the snapshot route and of the BCF XML export needs no network.
 */
export interface FakeGatewayOptions {
  datasetId?: string;
  datasetDigest: string;
  /** N-Quads returned for every CONSTRUCT. */
  payload: string;
  /** Fails the health request, to test error handling. */
  healthStatus?: number;
  /** Fails the query request, to test error handling. */
  queryStatus?: number;
  /** Bytes served for each blob URL, keyed by the full URL. */
  blobs?: Record<string, Uint8Array>;
  /** Fails every blob request, to test a snapshot that cannot be read. */
  blobStatus?: number;
}

export interface FakeGateway {
  fetch: typeof globalThis.fetch;
  healthRequests: number;
  queryRequests: number;
  blobRequests: number;
  /** Swaps the payload and digest, as a real dataset change would. */
  update(options: Partial<FakeGatewayOptions>): void;
}

export function createFakeGateway(options: FakeGatewayOptions): FakeGateway {
  let state = { datasetId: "test", ...options };
  const gateway: FakeGateway = {
    healthRequests: 0,
    queryRequests: 0,
    blobRequests: 0,
    update(next) {
      state = { ...state, ...next };
    },
    fetch: (async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);

      if (url.endsWith("/health")) {
        gateway.healthRequests += 1;
        if (state.healthStatus && state.healthStatus !== 200) {
          return new Response("no", { status: state.healthStatus });
        }
        return Response.json({
          ok: true,
          datasetId: state.datasetId,
          datasetDigest: state.datasetDigest,
        });
      }

      // The blob mount. A GET that is not a SPARQL query asks for bytes.
      if (init?.method !== "POST" && (state.blobs || state.blobStatus)) {
        gateway.blobRequests += 1;
        if (state.blobStatus && state.blobStatus !== 200) {
          return new Response("no", { status: state.blobStatus });
        }
        const bytes = state.blobs?.[url];
        if (!bytes) return new Response("no", { status: 404 });
        return new Response(bytes, {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        });
      }

      if (init?.method !== "POST") {
        throw new Error(`Unexpected request to ${url}`);
      }
      gateway.queryRequests += 1;
      if (state.queryStatus && state.queryStatus !== 200) {
        return new Response("no", { status: state.queryStatus });
      }
      return new Response(state.payload, {
        status: 200,
        headers: { "content-type": "application/n-quads" },
      });
    }) as typeof globalThis.fetch,
  };
  return gateway;
}

const BCF = "https://w3id.org/bcfOWL#";
const DCTERMS = "http://purl.org/dc/terms/";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const SPOT = "https://w3id.org/spot#";
const GOM = "https://w3id.org/gom#";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const DCAT = "http://www.w3.org/ns/dcat#";
const EX = "https://example.org/test#";

/** Where the sample Viewpoint's snapshot is served from. */
export const SAMPLE_SNAPSHOT_URL = "http://gateway.test/assets/images/v1.png";

/**
 * A minimal but complete BCF graph: one project, one topic, one comment, and
 * one camera-backed viewpoint whose pose sits two levels deep.
 *
 * The nesting is deliberate. A single-level chain would still pass if the
 * composition were truncated.
 */
export function sampleGraph(
  options: {
    topicTitle?: string;
    extraTopic?: boolean;
    /** Gives the Viewpoint a snapshot at `SAMPLE_SNAPSHOT_URL`. */
    snapshot?: boolean;
  } = {},
): string {
  const title = options.topicTitle ?? "Sample topic";
  const lines = [
    `<${EX}project> <${RDF_TYPE}> <${BCF}Project> .`,
    `<${EX}project> <${DCTERMS}identifier> "P1" .`,
    `<${EX}project> <${DCTERMS}title> "Sample project" .`,
    `<${EX}project> <${BCF}referenceSpace> <${EX}assetspace> .`,

    `<${EX}topic> <${RDF_TYPE}> <${BCF}Topic> .`,
    `<${EX}topic> <${BCF}hasProject> <${EX}project> .`,
    `<${EX}topic> <${DCTERMS}identifier> "T1" .`,
    `<${EX}topic> <${DCTERMS}title> "${title}" .`,
    `<${EX}topic> <${DCTERMS}creator> <${EX}anna> .`,
    `<${EX}topic> <${DCTERMS}created> "2025-01-01T09:00:00+01:00"^^<${XSD}dateTime> .`,
    `<${EX}anna> <${DCTERMS}identifier> "anna.keller" .`,

    `<${EX}comment> <${RDF_TYPE}> <${BCF}Comment> .`,
    `<${EX}comment> <${BCF}hasProject> <${EX}project> .`,
    `<${EX}comment> <${BCF}hasTopic> <${EX}topic> .`,
    `<${EX}comment> <${DCTERMS}identifier> "C1" .`,
    `<${EX}comment> <${DCTERMS}created> "2025-01-02T09:00:00+01:00"^^<${XSD}dateTime> .`,
    `<${EX}comment> <${DCTERMS}creator> <${EX}anna> .`,
    `<${EX}comment> <${BCF}hasCommentText> "A comment." .`,

    `<${EX}viewpoint> <${RDF_TYPE}> <${BCF}Viewpoint> .`,
    `<${EX}viewpoint> <${BCF}hasProject> <${EX}project> .`,
    `<${EX}viewpoint> <${BCF}hasTopic> <${EX}topic> .`,
    `<${EX}viewpoint> <${DCTERMS}identifier> "V1" .`,
    `<${EX}viewpoint> <${BCF}hasPerspectiveCamera> <${EX}camera> .`,
    `<${EX}camera> <${BCF}hasFieldOfView> "60.0"^^<${XSD}double> .`,
    `<${EX}camera> <${BCF}hasAspectRatio> "1.777"^^<${XSD}double> .`,

    // pose -> floor -> assetspace, so the chain has to compose two levels.
    `<${EX}assetspace> <${RDF_TYPE}> <${SPOT}AssetSpace> .`,
    `<${EX}floor> <${RDF_TYPE}> <${SPOT}HorizontalAreaSpace> .`,
    `<${EX}floor> <${SPOT}hasAppearance> <${EX}floor-app> .`,
    `<${EX}floor-app> <${SPOT}appearsIn> <${EX}assetspace> .`,
    `<${EX}floor-app> <${GOM}hasTransformationMatrix> "[1,0,0,0,0,1,0,0,0,0,1,0,100,0,0,1]"^^<${GOM}columnMajorArray> .`,
    `<${EX}pose> <${RDF_TYPE}> <${SPOT}PointSpace> .`,
    `<${EX}pose> <${SPOT}represents> <${EX}camera> .`,
    `<${EX}pose> <${SPOT}hasAppearance> <${EX}pose-app> .`,
    `<${EX}pose-app> <${SPOT}appearsIn> <${EX}floor> .`,
    `<${EX}pose-app> <${GOM}hasTransformationMatrix> "[1,0,0,0,0,1,0,0,0,0,1,0,1,2,3,1]"^^<${GOM}columnMajorArray> .`,
  ];

  if (options.snapshot) {
    // A snapshot is an image with a DCAT distribution. The bytes live behind
    // the download URL, on the gateway's blob mount, never in this service.
    lines.push(
      `<${EX}viewpoint> <${BCF}hasSnapshot> <${EX}snapshot> .`,
      `<${EX}snapshot> <${DCAT}distribution> <${EX}snapshot-dist> .`,
      `<${EX}snapshot-dist> <${DCAT}mediaType> "image/png" .`,
      `<${EX}snapshot-dist> <${DCAT}downloadURL> <${SAMPLE_SNAPSHOT_URL}> .`,
    );
  }

  if (options.extraTopic) {
    lines.push(
      `<${EX}topic2> <${RDF_TYPE}> <${BCF}Topic> .`,
      `<${EX}topic2> <${BCF}hasProject> <${EX}project> .`,
      `<${EX}topic2> <${DCTERMS}identifier> "T2" .`,
      `<${EX}topic2> <${DCTERMS}title> "Second topic" .`,
      `<${EX}topic2> <${DCTERMS}creator> <${EX}anna> .`,
      `<${EX}topic2> <${DCTERMS}created> "2025-02-01T09:00:00+01:00"^^<${XSD}dateTime> .`,
    );
  }

  return lines.join("\n");
}

export const SAMPLE_IRIS = { EX };
