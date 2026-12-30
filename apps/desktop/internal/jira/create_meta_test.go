package jira

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func TestIssueTypesExplainMissingCreatePermission(t *testing.T) {
	for name, test := range map[string]struct {
		status  int
		body    string
		allowed string
		want    string
	}{
		"empty 400":         {400, "", "false", ErrCreateDenied.Error()},
		"empty list":        {200, `{"values":[],"total":0,"last":true}`, "false", ErrCreateDenied.Error()},
		"message from Jira": {400, `{"errorMessages":["Project 10001 is archived"],"errors":{}}`, "true", "Project 10001 is archived"},
		"silent 400":        {400, `{"errorMessages":[],"errors":{}}`, "true", "without giving a reason"},
	} {
		t.Run(name, func(t *testing.T) {
			client := serverClient(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/rest/api/2/mypermissions" {
					if r.URL.Query().Get("projectId") != "10001" {
						t.Errorf("query = %s", r.URL.RawQuery)
					}
					fmt.Fprintf(w, `{"permissions":{"CREATE_ISSUES":{"havePermission":%s}}}`, test.allowed)
					return
				}
				w.WriteHeader(test.status)
				fmt.Fprint(w, test.body)
			})
			_, err := client.ListIssueTypes(context.Background(), "10001")
			if err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("err = %v", err)
			}
		})
	}
}

func TestIssueTypesKeepJiraErrorWhenPermissionsAreUnavailable(t *testing.T) {
	client := serverClient(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadRequest) })
	if _, err := client.ListIssueTypes(context.Background(), "10001"); err == nil || errors.Is(err, ErrCreateDenied) {
		t.Fatalf("err = %v", err)
	}
}

func TestCreateFieldsLoadEveryPage(t *testing.T) {
	client := serverClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("startAt") == "0" {
			fmt.Fprint(w, `{"values":[{"fieldId":"summary","name":"Summary","required":true}],"total":2,"last":false}`)
			return
		}
		fmt.Fprint(w, `{"values":[{"fieldId":"customfield_1","name":"Team","required":true}],"total":2,"last":true}`)
	})
	fields, err := client.ListCreateFields(context.Background(), "10001", "3")
	if err != nil || len(fields) != 2 || fields[1].Key != "customfield_1" {
		t.Fatalf("fields = %+v, err = %v", fields, err)
	}
}

func TestCreateMetaSupportsJiraBefore84(t *testing.T) {
	client := serverClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rest/api/2/issue/createmeta" {
			http.NotFound(w, r)
			return
		}
		if r.URL.Query().Get("projectIds") != "10001" {
			t.Errorf("query = %s", r.URL.RawQuery)
		}
		fmt.Fprint(w, `{"projects":[{"id":"10001","issuetypes":[{"id":"3","name":"Task","subtask":false,"fields":{"summary":{"name":"Summary","required":true},"customfield_1":{"name":"Team","required":true}}}]}]}`)
	})
	types, err := client.ListIssueTypes(context.Background(), "10001")
	if err != nil || len(types) != 1 || types[0].Name != "Task" {
		t.Fatalf("types = %+v, err = %v", types, err)
	}
	fields, err := client.ListCreateFields(context.Background(), "10001", "3")
	if err != nil || len(fields) != 2 || fields[0].Key != "customfield_1" || !fields[0].Required {
		t.Fatalf("fields = %+v, err = %v", fields, err)
	}
}

func TestCreatableProjects(t *testing.T) {
	server := func(modern bool) Client {
		return serverClient(t, func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/rest/api/2/issue/createmeta":
				if modern {
					http.NotFound(w, r)
					return
				}
				fmt.Fprint(w, `{"projects":[{"key":"OLD"}]}`)
			case "/rest/api/2/project":
				fmt.Fprint(w, `[{"id":"1","key":"SOGL"},{"id":"2","key":"APP"},{"id":"3","key":"OPS"}]`)
			case "/rest/api/2/mypermissions":
				key := r.URL.Query().Get("projectKey")
				if key == "OPS" {
					http.Error(w, "", http.StatusBadGateway)
					return
				}
				fmt.Fprintf(w, `{"permissions":{"CREATE_ISSUES":{"havePermission":%t}}}`, key == "APP")
			default:
				t.Error(r.URL)
			}
		})
	}
	if keys, err := server(true).CreatableProjects(context.Background()); err != nil || strings.Join(keys, ",") != "APP,OPS" {
		t.Fatal("a project that could not be checked stays available", keys, err)
	}
	if keys, err := server(false).CreatableProjects(context.Background()); err != nil || strings.Join(keys, ",") != "OLD" {
		t.Fatal(keys, err)
	}
}
