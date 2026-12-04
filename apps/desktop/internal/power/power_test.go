package power

import "testing"

type fake struct{ acquired, released int }

func (f *fake) Acquire() (uint32, error) { f.acquired++; return 13, nil }
func (f *fake) Release(id uint32) error {
	if id == 13 {
		f.released++
	}
	return nil
}
func TestModes(t *testing.T) {
	f := &fake{}
	c := Controller{Native: f}
	for _, v := range []struct {
		mode    string
		working bool
	}{{"off", true}, {"agent", false}, {"agent", true}, {"on", false}, {"off", true}, {"on", false}, {"agent", false}} {
		if err := c.Update(v.mode, v.working); err != nil {
			t.Fatal(err)
		}
	}
	if f.acquired != 2 || f.released != 2 {
		t.Fatal(f)
	}
}
