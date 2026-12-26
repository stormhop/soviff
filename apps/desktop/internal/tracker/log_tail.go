package tracker

type LogTail struct {
	data  []byte
	total int64
}

func NewLogTail(limit int) *LogTail {
	return &LogTail{data: make([]byte, max(0, limit))}
}

func (t *LogTail) Write(chunk []byte) (int, error) {
	limit := len(t.data)
	size := len(chunk)
	t.total += int64(size)
	if limit > 0 && size > 0 {
		if size > limit {
			chunk = chunk[size-limit:]
		}
		start := (t.total - int64(len(chunk))) % int64(limit)
		n := copy(t.data[start:], chunk)
		copy(t.data, chunk[n:])
	}
	return size, nil
}

func (t *LogTail) Truncated() bool {
	return t.total > int64(len(t.data))
}

func (t *LogTail) Bytes() []byte {
	limit := int64(len(t.data))
	if limit == 0 || !t.Truncated() {
		return t.data[:min(limit, t.total)]
	}
	offset := t.total % limit
	return append(t.data[offset:limit:limit], t.data[:offset]...)
}
