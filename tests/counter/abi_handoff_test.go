// CI overlay for atto-common-source/verification/theatre-raft-reference.
// Reuse the real voter and authenticated TCP process fixture. The parent
// controls delivery and observes Applied, never a local proposal result.
package reference

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestActorABIHandoff(t *testing.T) {
	dir := os.Getenv("ATTO_ABI_TRACE")
	if dir == "" {
		t.Fatal("missing trace directory")
	}
	var plan struct {
		Log      []string
		Minority string
	}
	data, err := os.ReadFile(filepath.Join(dir, "plan.json"))
	must(t, err)
	must(t, json.Unmarshal(data, &plan))
	if len(plan.Log) != 13 || plan.Minority == "" || slices.Contains(plan.Log, plan.Minority) {
		t.Fatal("invalid handoff plan")
	}

	root := t.TempDir()
	all := []uint64{1, 2, 3, 4, 5}
	majority := all[2:]
	var nodes [6]*workerProcess
	var state [6]processResponse
	var queue []peerEnvelope
	split := false
	start := func(id uint64, fresh bool) {
		nodes[id] = launchProcess(t, filepath.Join(root, fmt.Sprint(id)), id, fresh)
		state[id] = processResponse{}
	}
	call := func(id uint64, req processRequest) {
		out := nodes[id].call(t, req)
		if !out.OK {
			t.Fatalf("voter %d rejected %s", id, req.Op)
		}
		state[id] = out
		queue = append(queue, out.Messages...)
	}
	drain := func() {
		for round := 0; round < 2000; round++ {
			batch := queue
			queue = nil
			busy := len(batch) != 0
			for _, m := range batch {
				if !split || (m.From <= 2) == (m.To <= 2) {
					call(m.To, processRequest{Op: "step", Peer: m})
				}
			}
			for _, id := range all {
				call(id, processRequest{Op: "poll"})
				busy = busy || state[id].Ready
			}
			if !busy && len(queue) == 0 {
				return
			}
		}
		t.Fatal("relay did not settle")
	}
	tick := func() {
		for _, id := range all {
			call(id, processRequest{Op: "tick"})
		}
		drain()
	}
	check := func(ids []uint64, n int) {
		t.Helper()
		for _, id := range ids {
			if !slices.Equal(state[id].Applied, plan.Log[:n]) {
				t.Fatalf("voter %d expected prefix %d, got %v", id, n, state[id].Applied)
			}
		}
	}
	for _, id := range all {
		start(id, true)
	}
	drain()
	call(1, processRequest{Op: "campaign"})
	drain()
	if !state[1].Leader {
		t.Fatal("initial election failed")
	}
	call(1, processRequest{Op: "propose", Value: plan.Log[0]})
	drain()
	check(all, 1)

	split = true
	call(1, processRequest{Op: "propose", Value: plan.Minority})
	drain()
	check(all, 1)
	var leader uint64
	for round := 0; round < 150 && leader == 0; round++ {
		tick()
		check(all, 1)
		for _, id := range majority {
			if state[id].Leader {
				leader = id
				break
			}
		}
	}
	if leader == 0 {
		t.Fatal("no majority leader")
	}
	for i := 1; i < len(plan.Log); i++ {
		call(leader, processRequest{Op: "propose", Value: plan.Log[i]})
		drain()
		check(majority, i+1)
		check(all[:2], 1)
	}
	split = false
	for i := 0; i < 10; i++ {
		tick()
	}
	check(all, len(plan.Log))
	for _, id := range all {
		nodes[id].kill(t)
	}
	for _, id := range all {
		start(id, false)
	}
	drain()
	check(all, len(plan.Log))
	var histories [][]string
	for _, id := range all {
		histories = append(histories, state[id].Applied)
	}
	output, err := json.Marshal(histories)
	must(t, err)
	must(t, os.WriteFile(filepath.Join(dir, "applied.json"), output, 0600))
}
