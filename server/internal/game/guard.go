package game

import (
	"context"
	"fmt"
	"log/slog"
	"runtime/debug"
	"time"
)

const beginsAgain = time.Minute // after a crash in the background

// guard does a part of the work that goes on beside the events. A mistake in it must not stop the server, which would
// start again and meet the same data. It is written into the log, and only this part begins again after a pause.
func guard(ctx context.Context, what string, pause time.Duration, work func(ctx context.Context)) {
	for ctx.Err() == nil {
		err := caught(what, func() error { work(ctx); return nil })
		if err == nil {
			return
		}
		select {
		case <-ctx.Done():
		case <-time.After(pause):
		}
	}
}

// caught makes an error out of a crash, with the place in the log.
func caught(what string, do func() error) (err error) {
	defer func() {
		if r := recover(); r != nil {
			slog.Error("crashed", "in", what, "reason", r, "stack", string(debug.Stack()))
			err = fmt.Errorf("crashed: %v", r)
		}
	}()
	return do()
}
