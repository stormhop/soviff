package power

type Assertion interface {
	Acquire() (uint32, error)
	Release(uint32) error
}
type Controller struct {
	Native Assertion
	id     uint32
}

func (c *Controller) Update(mode string, working bool) error {
	want := mode == "on" || mode == "agent" && working
	if want && c.id == 0 {
		id, err := c.Native.Acquire()
		if err == nil {
			c.id = id
		}
		return err
	}
	if !want && c.id != 0 {
		if err := c.Native.Release(c.id); err != nil {
			return err
		}
		c.id = 0
	}
	return nil
}
