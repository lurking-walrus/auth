const hello = () => Response.json({ hello: "world" });
export const { GET, POST } = { GET: hello, POST: hello };
