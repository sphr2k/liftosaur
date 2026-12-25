// Runs upstream's API in workerd on upstream's own in-memory test doubles.
import { UserDao, userTableNames } from "../upstream/lambda/dao/userDao";
import { SessionCookie_build } from "../upstream/lambda/utils/sessionCookie";
import { buildMockDi } from "../upstream/test/utils/mockDi";
import { MockLogUtil } from "../upstream/test/utils/mockLogUtil";
import { handleApi } from "../src/api";

const outbound: string[] = [];
const di = buildMockDi(new MockLogUtil(), (async (input: RequestInfo) => {
  outbound.push(String(input));
  return new Response("{}");
}) as never);

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/test/seed") {
      const user = UserDao.build("fixture", "fixture@example.com", {});
      await new UserDao(di).store(user);
      const { cookie } = SessionCookie_build("fixture", await di.secrets.getCookieSecret(), Date.now());
      return Response.json({ cookie: cookie.split(";")[0] });
    }
    if (url.pathname === "/test/state") {
      const history = di.dynamo.data[userTableNames.prod.historyRecords] ?? {};
      return Response.json({ stored: Object.keys(history).length, outbound });
    }
    return handleApi(request, di);
  },
};
