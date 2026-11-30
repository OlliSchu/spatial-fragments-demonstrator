/** Sends a SELECT query to a remote SPARQL endpoint. */

export interface EndpointResponse {
  ok: boolean;
  status: number;
  contentType: string | undefined;
  body: string;
}

export async function postSelectQuery(
  endpoint: string,
  query: string,
): Promise<EndpointResponse> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      accept: "application/sparql-results+json",
      "content-type": "application/sparql-query",
    },
    body: query,
  });
  return {
    ok: response.ok,
    status: response.status,
    contentType: response.headers.get("content-type") ?? undefined,
    body: await response.text(),
  };
}
