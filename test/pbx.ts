// A minimal project.pbxproj for tests: native targets, each with its source files and build settings.
export const PBX = (targets: { id: string; name: string; type: string; settings: string; files?: string[] }[]) => `// !$*UTF8*$!
{
  archiveVersion = 1; objectVersion = 56;
  objects = {
    P1 = { isa = PBXProject; buildConfigurationList = L0; mainGroup = G1; targets = ( ${targets.map((t) => t.id).join(", ")} ); };
    G1 = { isa = PBXGroup; children = ( ${targets.flatMap((t) => (t.files ?? []).map((_, i) => `FR${t.id}${i}`)).join(", ")} ); sourceTree = "<group>"; };
    L0 = { isa = XCConfigurationList; buildConfigurations = ( C0 ); };
    C0 = { isa = XCBuildConfiguration; name = Debug; buildSettings = { SDKROOT = iphoneos; }; };
${targets.map((t) => `    ${t.id} = { isa = PBXNativeTarget; name = ${t.name}; productType = "com.apple.product-type.${t.type}"; buildConfigurationList = L${t.id}; buildPhases = ( S${t.id} ); dependencies = ( ); };
    S${t.id} = { isa = PBXSourcesBuildPhase; files = ( ${(t.files ?? []).map((_, i) => `BF${t.id}${i}`).join(", ")} ); };
${(t.files ?? []).map((f, i) => `    BF${t.id}${i} = { isa = PBXBuildFile; fileRef = FR${t.id}${i}; };\n    FR${t.id}${i} = { isa = PBXFileReference; path = ${f}; sourceTree = "<group>"; };`).join("\n")}
    L${t.id} = { isa = XCConfigurationList; buildConfigurations = ( C${t.id} ); };
    C${t.id} = { isa = XCBuildConfiguration; name = Debug; buildSettings = { ${t.settings} }; };`).join("\n")}
  };
  rootObject = P1;
}
`;
