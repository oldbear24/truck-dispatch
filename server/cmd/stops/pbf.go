package main

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
	"runtime"
	"sync"
)

// This reads as much of the PBF format of OpenStreetMap as the search for places
// needs: tags and positions of nodes, and tags and nodes of ways. See
// https://wiki.openstreetmap.org/wiki/PBF_Format.

// message is a protobuf message.
type message []byte

func (m *message) varint() uint64 {
	v, n := binary.Uvarint(*m)
	if n <= 0 {
		panic(errors.New("the file is broken"))
	}
	*m = (*m)[n:]
	return v
}

func (m *message) signed() int64 { v := m.varint(); return int64(v>>1) ^ -int64(v&1) }

// each calls f for every field: with a number, or with the data of the others.
func (m message) each(f func(field int, v uint64, data message)) {
	for len(m) > 0 {
		key := m.varint()
		switch key & 7 {
		case 0:
			f(int(key>>3), m.varint(), nil)
		case 1:
			m = m[8:]
		case 2:
			n := m.varint()
			f(int(key>>3), 0, m[:n])
			m = m[n:]
		case 5:
			m = m[4:]
		default:
			panic(fmt.Errorf("unknown kind of field %d", key&7))
		}
	}
}

// field returns the data of one field, or nothing.
func (m message) field(want int) (found message) {
	m.each(func(n int, _ uint64, data message) {
		if n == want {
			found = data
		}
	})
	return found
}

// block is some thousand nodes or ways with their common table of texts.
type block struct {
	texts       []string
	groups      []message
	step        int64 // of a position, in nanodegrees
	north, east int64
}

func (b block) position(lat, lon int64) (float64, float64) {
	return 1e-9 * float64(b.north+b.step*lat), 1e-9 * float64(b.east+b.step*lon)
}

func readBlock(m message) block {
	b := block{step: 100}
	m.each(func(n int, v uint64, data message) {
		switch n {
		case 1:
			data.each(func(_ int, _ uint64, text message) { b.texts = append(b.texts, string(text)) })
		case 2:
			b.groups = append(b.groups, data)
		case 17:
			b.step = int64(v)
		case 19:
			b.north = int64(v)
		case 20:
			b.east = int64(v)
		}
	})
	return b
}

// readFile gives all blocks of a file to do, on several processors at once.
func readFile(path string, do func(block)) (err error) {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	work := make(chan message, 16)
	var wg sync.WaitGroup
	var once sync.Once
	for range max(runtime.NumCPU()-1, 1) {
		wg.Go(func() {
			for m := range work {
				func() {
					defer func() {
						if r := recover(); r != nil {
							once.Do(func() { err = fmt.Errorf("%s: %v", path, r) })
						}
					}()
					do(readBlock(unpack(m)))
				}()
			}
		})
	}
	read := func() error {
		var size [4]byte
		for {
			if _, err := io.ReadFull(file, size[:]); err == io.EOF {
				return nil
			} else if err != nil {
				return err
			}
			head := make(message, binary.BigEndian.Uint32(size[:]))
			if _, err := io.ReadFull(file, head); err != nil {
				return err
			}
			var kind string
			var length uint64
			head.each(func(n int, v uint64, data message) {
				switch n {
				case 1:
					kind = string(data)
				case 3:
					length = v
				}
			})
			data := make(message, length)
			if _, err := io.ReadFull(file, data); err != nil {
				return err
			}
			if kind == "OSMData" {
				work <- data
			}
		}
	}
	failure := read()
	close(work)
	wg.Wait()
	return errors.Join(err, failure)
}

func unpack(m message) message {
	if raw := m.field(1); raw != nil {
		return raw
	}
	r, err := zlib.NewReader(bytes.NewReader(m.field(3)))
	if err != nil {
		panic(err)
	}
	out, err := io.ReadAll(r)
	if err != nil {
		panic(err)
	}
	return out
}

type node struct {
	id       int64
	lat, lon float64
	tags     map[string]string // nil without any
}

func (b block) nodes(do func(node)) {
	for _, g := range b.groups {
		dense := g.field(2)
		ids, lats, lons, tags := dense.field(1), dense.field(8), dense.field(9), dense.field(10)
		var id, lat, lon int64
		for len(ids) > 0 {
			id, lat, lon = id+ids.signed(), lat+lats.signed(), lon+lons.signed()
			n := node{id: id}
			n.lat, n.lon = b.position(lat, lon)
			for len(tags) > 0 {
				key := tags.varint()
				if key == 0 {
					break
				}
				if n.tags == nil {
					n.tags = map[string]string{}
				}
				n.tags[b.texts[key]] = b.texts[tags.varint()]
			}
			do(n)
		}
	}
}

type way struct {
	id    int64
	tags  map[string]string
	nodes []int64
}

func (b block) ways(do func(way)) {
	for _, g := range b.groups {
		g.each(func(n int, _ uint64, data message) {
			if n != 3 {
				return
			}
			w := way{tags: map[string]string{}}
			var keys, values, refs message
			data.each(func(n int, v uint64, data message) {
				switch n {
				case 1:
					w.id = int64(v)
				case 2:
					keys = data
				case 3:
					values = data
				case 8:
					refs = data
				}
			})
			for len(keys) > 0 {
				w.tags[b.texts[keys.varint()]] = b.texts[values.varint()]
			}
			var id int64
			for len(refs) > 0 {
				id += refs.signed()
				w.nodes = append(w.nodes, id)
			}
			do(w)
		})
	}
}

type relation struct {
	id   int64
	tags map[string]string
	ways []int64 // of its border, for an area
}

func (b block) relations(do func(relation)) {
	for _, g := range b.groups {
		g.each(func(n int, _ uint64, data message) {
			if n != 4 {
				return
			}
			r := relation{tags: map[string]string{}}
			var keys, values, roles, ids, kinds message
			data.each(func(n int, v uint64, data message) {
				switch n {
				case 1:
					r.id = int64(v)
				case 2:
					keys = data
				case 3:
					values = data
				case 8:
					roles = data
				case 9:
					ids = data
				case 10:
					kinds = data
				}
			})
			for len(keys) > 0 {
				r.tags[b.texts[keys.varint()]] = b.texts[values.varint()]
			}
			var id int64
			for len(ids) > 0 {
				id += ids.signed()
				role, isWay := b.texts[roles.varint()], kinds.varint() == 1
				if isWay && (role == "" || role == "outer" || role == "inner") {
					r.ways = append(r.ways, id)
				}
			}
			do(r)
		})
	}
}
