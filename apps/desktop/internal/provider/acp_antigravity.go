package provider

import (
	"context"
	"slices"
	"strings"

	acp "github.com/coder/acp-go-sdk"
)

var antigravityEfforts = []string{"none", "minimal", "low", "medium", "high", "xhigh", "max"}

func antigravityVariant(id string) (family, effort, separator string) {
	if at := strings.LastIndexAny(id, ":-"); at > 0 && slices.Contains(antigravityEfforts, id[at+1:]) {
		return id[:at], id[at+1:], id[at : at+1]
	}
	return "", "", ""
}

func antigravityModelFamilies(options []acp.SessionConfigSelectOption) map[string]map[string]string {
	ids := map[string]bool{}
	for _, option := range options {
		ids[string(option.Value)] = true
	}
	families := map[string]map[string]string{}
	for _, separator := range []string{"-", ":"} {
		grouped := map[string]map[string]string{}
		for _, option := range options {
			id := string(option.Value)
			family, effort, sep := antigravityVariant(id)
			if sep != separator || sep == "-" && ids[family] {
				continue
			}
			if grouped[family] == nil {
				grouped[family] = map[string]string{}
			}
			grouped[family][effort] = id
		}
		for family, levels := range grouped {
			if len(levels) > 1 {
				families[family] = levels
			}
		}
	}
	return families
}

func antigravityModelChoice(options []acp.SessionConfigOption, model, effort string) (string, bool) {
	sel := acpModelOption(options)
	if sel == nil {
		return model, false
	}
	choices := selectOptions(sel)
	families := antigravityModelFamilies(choices)
	family, oldEffort, _ := antigravityVariant(model)
	if families[family][oldEffort] == model && family != "" {
		model = family
		if effort == "" {
			effort = oldEffort
		}
	}
	current := string(sel.CurrentValue)
	currentFamily, currentEffort, _ := antigravityVariant(current)
	if model == "" && families[currentFamily][currentEffort] == current && currentFamily != "" {
		model = currentFamily
	}
	levels := families[model]
	if len(levels) == 0 {
		return model, false
	}
	if id := levels[effort]; id != "" {
		return id, true
	}
	if currentFamily == model && levels[currentEffort] == current {
		return current, true
	}
	if slices.ContainsFunc(choices, func(choice acp.SessionConfigSelectOption) bool { return string(choice.Value) == model }) {
		return model, false
	}
	for _, level := range antigravityEfforts {
		if id := levels[level]; id != "" {
			return id, true
		}
	}
	return model, false
}

func acpEffortOption(options []acp.SessionConfigOption) *acp.SessionConfigOptionSelect {
	var effort, legacy *acp.SessionConfigOptionSelect
	for _, option := range options {
		sel := option.Select
		if sel == nil {
			continue
		}
		if sel.Category != nil && *sel.Category == "thought_level" &&
			(effort == nil || len(selectOptions(sel)) > len(selectOptions(effort))) {
			effort = sel
		}
		if sel.Id == "thinking_level" {
			legacy = sel
		}
	}
	if effort != nil {
		return effort
	}
	return legacy
}

func ReadAntigravityModelListing(result *ACPSetup, listing string) {
	var choices acp.SessionConfigSelectOptionsUngrouped
	for line := range strings.SplitSeq(listing, "\n") {
		id, name, ok := strings.Cut(strings.TrimSpace(line), "\t")
		if ok && id != "" && name != "" && !strings.Contains(name, "\t") {
			choices = append(choices, acp.SessionConfigSelectOption{Value: acp.SessionConfigValueId(id), Name: name})
		}
	}
	result.readModelChoices(choices, true)
}

func (s *acpSession) inspectModels(ctx context.Context, result *ACPSetup, options []acp.SessionConfigOption, probeEfforts bool) {
	model := acpModelOption(options)
	if model == nil {
		return
	}
	result.DefaultModel = string(model.CurrentValue)
	result.readModelChoices(selectOptions(model), s.cfg.Antigravity)
	for _, id := range result.Models {
		entry := result.ModelOptions[id]
		switch {
		case len(entry.Efforts) != 0:
			if family, effort, _ := antigravityVariant(string(model.CurrentValue)); family == id {
				entry.DefaultEffort = effort
			} else if id == result.DefaultModel {
				if current := acpEffortOption(options); current != nil && slices.Contains(entry.Efforts, string(current.CurrentValue)) {
					entry.DefaultEffort = string(current.CurrentValue)
				}
			}
		case id == result.DefaultModel:
			entry.setEfforts(acpEffortOption(options))
		case probeEfforts && ctx.Err() == nil:
			updated, err := s.setConfigOption(ctx, model.Id, id)
			if selected := acpModelOption(updated); err == nil && (selected == nil || string(selected.CurrentValue) == id) {
				entry.setEfforts(acpEffortOption(updated))
			}
		}
		result.ModelOptions[id] = entry
	}
}

func (result *ACPSetup) readModelChoices(choices []acp.SessionConfigSelectOption, antigravity bool) {
	result.ModelOptions = map[string]ACPModel{}
	families := map[string]map[string]string{}
	if antigravity {
		families = antigravityModelFamilies(choices)
	}
	for _, choice := range choices {
		id := string(choice.Value)
		name := choice.Name
		family, level, separator := antigravityVariant(id)
		var efforts []string
		if family != "" && families[family][level] == id {
			if id == result.DefaultModel {
				result.DefaultModel = family
			}
			id = family
			if suffix := strings.LastIndex(name, " ("); suffix >= 0 && strings.HasSuffix(name, ")") {
				name = name[:suffix]
			} else {
				name = strings.TrimSuffix(name, separator+level)
			}
		}
		for _, level := range antigravityEfforts {
			if families[id][level] != "" {
				efforts = append(efforts, level)
			}
		}
		if _, exists := result.ModelOptions[id]; !exists {
			result.Models = append(result.Models, id)
			result.ModelOptions[id] = ACPModel{Name: name, Efforts: efforts}
		}
	}
}

func (m *ACPModel) setEfforts(option *acp.SessionConfigOptionSelect) {
	if option == nil {
		return
	}
	m.DefaultEffort = string(option.CurrentValue)
	for _, choice := range selectOptions(option) {
		value := string(choice.Value)
		if value != "" && !slices.Contains(m.Efforts, value) {
			m.Efforts = append(m.Efforts, value)
		}
	}
}

func antigravityMode(sel *acp.SessionConfigOptionSelect, mode string) string {
	choices := selectOptions(sel)
	for _, candidate := range map[string][]string{"ask": {"default"}, "accept-edits": {"accept-edits", "auto_edit"}, "auto": {"auto"}, "full-access": {"yolo", "default"}}[mode] {
		if slices.ContainsFunc(choices, func(choice acp.SessionConfigSelectOption) bool { return string(choice.Value) == candidate }) {
			return candidate
		}
	}
	return ""
}
