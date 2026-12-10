"""Index the key, starting offset of its record and payload length in the existing snapshot."""
import pathlib,struct,sys
root=pathlib.Path(sys.argv[1])
with (root/'snapshot.bin').open('rb') as source, (root/'offsets.bin').open('wb') as out:
    while True:
        pos=source.tell(); header=source.read(18)
        if not header:break
        assert len(header)==18
        size=int.from_bytes(header[16:],'big'); assert len(source.read(size))==size
        out.write(header[:16]+struct.pack('>IH',pos,size))
