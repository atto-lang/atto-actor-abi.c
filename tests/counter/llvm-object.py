"""Linux x86-64 fallback when only the LLVM 19 shared library is installed."""
import ctypes as c
from pathlib import Path

lib = c.CDLL("libLLVM.so.19.1")
P, S, I = c.c_void_p, c.c_char_p, c.c_int

def api(name, result, *args):
    fn = getattr(lib, "LLVM"+name)
    fn.argtypes = args
    fn.restype = result
    return fn

for part in ("TargetInfo","Target","TargetMC","AsmPrinter"):
    api("InitializeX86"+part,None)()
triple = b"x86_64-unknown-linux-gnu"
target, error = P(), S()
def check(status):
    if status:
        raise RuntimeError(error.value)
check(api("GetTargetFromTriple",I,S,P,P)(triple,c.byref(target),c.byref(error)))
machine = api("CreateTargetMachine",P,P,S,S,S,I,I,I)(target,triple,b"generic",b"",2,2,0)
if not machine:
    raise RuntimeError("no target machine")
for name in ("codec","transition"):
    data = Path(name+".ll").read_bytes()
    context = api("ContextCreate",P)()
    buf = api("CreateMemoryBufferWithMemoryRangeCopy",P,S,c.c_size_t,S)(data,len(data),b"source")
    module = P()
    check(api("ParseIRInContext",I,P,P,P,P)(context,buf,c.byref(module),c.byref(error)))
    check(api("VerifyModule",I,P,I,P)(module,2,c.byref(error)))
    check(api("TargetMachineEmitToFile",I,P,P,S,I,P)(machine,module,(name+".o").encode(),1,c.byref(error)))
    api("DisposeModule",None,P)(module)
    api("ContextDispose",None,P)(context)
api("DisposeTargetMachine",None,P)(machine)
