export async function fetchObservationPicture(
  url: string,
): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`The picture answered ${response.status}.`);
  }
  return response.arrayBuffer();
}
