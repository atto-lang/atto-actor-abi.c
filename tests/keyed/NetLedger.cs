using System.Collections.Concurrent;
using Ores.Net.Runtime.Deploy;
using Ores.Net.Runtime.Http;
using Durable = Ores.Net.Runtime.Deploy.AttoDurableStatusV1;

if (args.Length != 1 || !File.Exists(args[0])) throw new ArgumentException("missing Java database");
var code = Oreslang.Generated.ProgramActors.Versions.Single();
if (code.Name != "Ledger") throw new InvalidOperationException("unexpected guest");
using var store = new AttoSqliteActorStoreV1(args[0]);
await using var actors = await AttoDurableActorRuntimeV1.StartAsync();
var outputs = new ConcurrentQueue<string>();
using (var table = new AttoDurableKeyedActorsV1(store,"tenant","test",code.Name,4,
        new[] { actors.Node("a",code) },(key,id,value) => outputs.Enqueue($"{key}/{id}={value}"),
        TimeSpan.FromSeconds(10)))
{
    if (await table.TellAsync("k","m1","a") != Durable.Duplicate)
        throw new InvalidOperationException("Java receipt missing");
    if (await table.TellAsync("k","m2","ä€😀") != Durable.Ok)
        throw new InvalidOperationException("fresh delivery refused");
    for (var i = 0; i < table.ShardCount; i++)
    {
        for (var turn = await table.DispatchNextAsync(i); turn.Status != Durable.Idle; turn = await table.DispatchNextAsync(i))
            if (turn.Status != Durable.Ok) throw new InvalidOperationException(turn.ToString());
    }
}
if (!outputs.SequenceEqual(new[] { "k/m2/0=start,a,ä€😀,", "k/m2/1=2", "k/m2/2=False" }))
    throw new InvalidOperationException(string.Join(" | ",outputs));
Console.WriteLine("PASS .NET Ledger version 2, reused Java receipt and state");
