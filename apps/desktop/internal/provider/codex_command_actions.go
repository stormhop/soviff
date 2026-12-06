package provider

type codexCommandAction struct {
	Type  string `json:"type"`
	Path  string `json:"path"`
	Query string `json:"query"`
}

func classifyCodexCommandActions(actions []codexCommandAction) (string, string) {
	class := ""
	target := ""
	for _, action := range actions {
		var next, value string
		switch action.Type {
		case "read":
			next, value = "read", action.Path
		case "search":
			next, value = "search", action.Query
		case "listFiles":
			next, value = "listFiles", action.Path
		default:
			continue
		}
		if class == "" {
			class, target = next, value
			continue
		}
		if class != next {
			return "", ""
		}
		if target != value {
			target = ""
		}
	}
	return class, target
}
