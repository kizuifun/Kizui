/** Written by the build, so it is not there to be checked before one. */
declare module "*/.open-next/worker.js" {
  const site: { fetch(request: Request, ...rest: unknown[]): Promise<Response> };
  export default site;
}
