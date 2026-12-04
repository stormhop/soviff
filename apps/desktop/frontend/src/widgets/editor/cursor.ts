import {create} from "zustand";
export const useEditorCursor=create<{tab:string;line:number}>(()=>({tab:"",line:1}));
