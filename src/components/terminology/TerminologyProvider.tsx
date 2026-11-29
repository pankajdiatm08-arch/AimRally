"use client";
import { createContext, useContext } from "react";
import { terms, type Terms } from "@/config/terminology";
const TerminologyContext=createContext<Terms>(terms);
export function TerminologyProvider({value,children}:{value:Terms;children:React.ReactNode}){return <TerminologyContext.Provider value={value}>{children}</TerminologyContext.Provider>;}
export function useTerms():Terms{return useContext(TerminologyContext);}
