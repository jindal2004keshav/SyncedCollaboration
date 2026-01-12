import {Link} from "react-router-dom";
// import "./Navbar.css";

const Navbar = () => {
    return (
        <>
        <div className="navbar">
            <Link to="/window1">Window1</Link>
            <Link to="/window2">Window2</Link>
            <Link to="/window3">Window3</Link>
        </div>
        </>
    )
}

export default Navbar;